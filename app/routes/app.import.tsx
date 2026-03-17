import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import {
  useLoaderData,
  useSubmit,
  useNavigation,
  useActionData,
  useFetcher,
} from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  Button,
  Banner,
  DataTable,
  ProgressBar,
  InlineStack,
  DropZone,
  Thumbnail,
  List,
  Badge,
  Box,
} from "@shopify/polaris";
import { NoteIcon } from "@shopify/polaris-icons";
import { authenticate } from "../shopify.server";
import { db } from "../db.server";
import { shopifyCreateRedirect } from "../lib/shopify-api.server";
import { logActivity } from "../lib/store.server";
import { useState, useCallback, useEffect } from "react";

// ==================== CSV PARSING ====================

interface CsvRow {
  source_path: string;
  target_path: string;
  redirect_type: string;
}

function parseCsv(text: string): CsvRow[] {
  const lines = text.trim().split("\n");
  if (lines.length < 2) return [];

  const header = lines[0]
    .toLowerCase()
    .split(",")
    .map((h) => h.trim().replace(/['"]/g, ""));
  const rows: CsvRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = lines[i].split(",").map((v) => v.trim().replace(/['"]/g, ""));
    const row: any = {};
    header.forEach((h, idx) => { row[h] = values[idx] ?? ""; });

    const source = row.source_path || row.source || row.path || row.from || "";
    const target = row.target_path || row.target || row.to || row.destination || "";
    const type = row.redirect_type || row.type || "301";

    if (source) {
      rows.push({
        source_path: source,
        target_path: target,
        redirect_type: type === "302" ? "TEMPORARY" : "PERMANENT",
      });
    }
  }
  return rows;
}

function validateRow(row: CsvRow, index: number): string | null {
  if (!row.source_path.startsWith("/"))
    return `Row ${index + 2}: Source path must start with /`;
  if (!row.target_path)
    return `Row ${index + 2}: Target path is required`;
  if (row.source_path === row.target_path)
    return `Row ${index + 2}: Source and target cannot be the same`;
  return null;
}

// ==================== BACKGROUND PROCESSOR ====================

/**
 * Process rows in batches of 10 with a 1-second pause between batches.
 * Runs fire-and-forget via setImmediate — the HTTP response is returned first.
 */
async function processImportJobInBackground(
  jobId: string,
  storeId: string,
  rows: CsvRow[],
  admin: any
): Promise<void> {
  const BATCH_SIZE = 10;
  let successCount = 0;
  let errorCount = 0;
  const errors: string[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const validationError = validateRow(row, i);

    if (validationError) {
      errors.push(validationError);
      errorCount++;
    } else {
      try {
        const existing = await db.redirect.findUnique({
          where: { storeId_sourcePath: { storeId, sourcePath: row.source_path } },
        });
        if (existing) {
          errors.push(`Row ${i + 2}: ${row.source_path} already has a redirect`);
          errorCount++;
        } else {
          let shopifyRedirectId: string | null = null;
          try {
            const sr = await shopifyCreateRedirect(admin, row.source_path, row.target_path);
            shopifyRedirectId = sr.id;
          } catch (e: any) {
            if (!e.message?.includes("taken")) {
              console.error("[import] Shopify error:", e);
            }
          }

          await db.redirect.create({
            data: {
              storeId,
              sourcePath: row.source_path,
              targetPath: row.target_path,
              redirectType: row.redirect_type,
              createdBy: "BULK_IMPORT",
              shopifyRedirectId,
              isActive: true,
            },
          });
          successCount++;
        }
      } catch (e: any) {
        errors.push(`Row ${i + 2}: ${e.message ?? "Unknown error"}`);
        errorCount++;
      }
    }

    // Update progress + pause between batches
    if ((i + 1) % BATCH_SIZE === 0 || i === rows.length - 1) {
      await db.importJob.update({
        where: { id: jobId },
        data: { processedRows: i + 1, successCount, errorCount },
      });
      if (i < rows.length - 1) {
        await new Promise((r) => setTimeout(r, 1_000));
      }
    }
  }

  // Finalize
  const job = await db.importJob.findUnique({ where: { id: jobId } });
  await db.importJob.update({
    where: { id: jobId },
    data: {
      status: errorCount === rows.length ? "FAILED" : "COMPLETED",
      processedRows: rows.length,
      successCount,
      errorCount,
      errors: JSON.stringify(errors.slice(0, 50)),
      completedAt: new Date(),
    },
  });

  if (job) {
    await logActivity(storeId, "import_completed", {
      fileName: job.fileName,
      successCount,
      errorCount,
    });
  }
}

// ==================== LOADER ====================

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) return json({ recentJobs: [], plan: "FREE" });

  const recentJobs = await db.importJob.findMany({
    where: { storeId: store.id },
    orderBy: { createdAt: "desc" },
    take: 5,
  });

  return json({
    recentJobs: recentJobs.map((j) => ({
      ...j,
      createdAt: j.createdAt.toISOString(),
      startedAt: j.startedAt?.toISOString() ?? null,
      completedAt: j.completedAt?.toISOString() ?? null,
    })),
    plan: store.plan,
  });
};

// ==================== ACTION ====================

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  const store = await db.store.findUnique({ where: { shopDomain: session.shop } });
  if (!store) return json({ error: "Store not found" }, { status: 404 });

  // ── Poll status ──────────────────────────────────────────────────────────
  if (intent === "check_status") {
    const jobId = formData.get("jobId") as string;
    if (!jobId) return json({ error: "jobId required" }, { status: 400 });

    const job = await db.importJob.findFirst({
      where: { id: jobId, storeId: store.id },
    });
    if (!job) return json({ error: "Job not found" }, { status: 404 });

    return json({
      job: {
        id: job.id,
        status: job.status,
        totalRows: job.totalRows,
        processedRows: job.processedRows,
        successCount: job.successCount,
        errorCount: job.errorCount,
        errors: (() => {
          try { return JSON.parse(job.errors) as string[]; }
          catch { return [] as string[]; }
        })(),
        completedAt: job.completedAt?.toISOString() ?? null,
      },
    });
  }

  // ── Start import ─────────────────────────────────────────────────────────
  if (intent === "start_import") {
    const csvData = formData.get("csvData") as string;
    const fileName = (formData.get("fileName") as string) || "import.csv";
    if (!csvData) return json({ error: "No CSV data provided" });

    const rows = parseCsv(csvData);
    if (rows.length === 0) {
      return json({ error: "No valid rows found. Check CSV format." });
    }

    const job = await db.importJob.create({
      data: {
        storeId: store.id,
        fileName,
        status: "PROCESSING",
        totalRows: rows.length,
        startedAt: new Date(),
      },
    });

    // Fire-and-forget: HTTP response returns immediately, processing continues.
    setImmediate(() => {
      processImportJobInBackground(job.id, store.id, rows, admin).catch(
        (err) => {
          console.error("[import] Background processing failed:", err);
          db.importJob
            .update({
              where: { id: job.id },
              data: { status: "FAILED", completedAt: new Date() },
            })
            .catch(() => {});
        }
      );
    });

    return json({ jobId: job.id, totalRows: rows.length });
  }

  return json({ error: "Unknown intent" }, { status: 400 });
};

// ==================== COMPONENT ====================

interface JobState {
  id: string;
  status: string;
  totalRows: number;
  processedRows: number;
  successCount: number;
  errorCount: number;
  errors: string[];
  completedAt: string | null;
}

export default function Import() {
  const { recentJobs } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();
  const navigation = useNavigation();
  const statusFetcher = useFetcher<{ job?: JobState; error?: string }>();
  const isStarting = navigation.state === "submitting";

  const [files, setFiles] = useState<File[]>([]);
  const [csvContent, setCsvContent] = useState<string>("");
  const [previewRows, setPreviewRows] = useState<string[][]>([]);
  const [parsedRows, setParsedRows] = useState<CsvRow[]>([]);
  const [rejectedFiles, setRejectedFiles] = useState<{ file: File; message: string }[]>([]);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [jobStatus, setJobStatus] = useState<JobState | null>(null);

  // When action returns a jobId, start tracking
  useEffect(() => {
    const data = actionData as any;
    if (data?.jobId) {
      setActiveJobId(data.jobId);
      setJobStatus(null);
    }
  }, [actionData]);

  // Poll every 2 seconds while a job is in progress
  useEffect(() => {
    if (
      !activeJobId ||
      jobStatus?.status === "COMPLETED" ||
      jobStatus?.status === "FAILED"
    ) return;

    const interval = setInterval(() => {
      const fd = new FormData();
      fd.append("intent", "check_status");
      fd.append("jobId", activeJobId);
      statusFetcher.submit(fd, { method: "POST" });
    }, 2_000);

    return () => clearInterval(interval);
  }, [activeJobId, jobStatus?.status]);

  // Update local status from poll response
  useEffect(() => {
    if (statusFetcher.data?.job) {
      setJobStatus(statusFetcher.data.job);
    }
  }, [statusFetcher.data]);

  const handleDrop = useCallback(
    async (_files: File[], acceptedFiles: File[], rejectedFiles: File[]) => {
      const rejected = rejectedFiles.map((f: any) => ({
        file: f.file ?? f,
        message: f.errors?.[0]?.message ?? "Invalid file type",
      }));
      setRejectedFiles(rejected);
      if (acceptedFiles.length === 0) return;

      const file = acceptedFiles[0];
      setFiles([file]);
      const text = await file.text();
      setCsvContent(text);
      setParsedRows(parseCsv(text));
      setPreviewRows(
        text.trim().split("\n").slice(0, 11).map((l) =>
          l.split(",").map((c) => c.trim().replace(/['"]/g, ""))
        )
      );
    },
    []
  );

  const handleImport = () => {
    if (!csvContent) return;
    const formData = new FormData();
    formData.append("intent", "start_import");
    formData.append("csvData", csvContent);
    formData.append("fileName", files[0]?.name ?? "import.csv");
    submit(formData, { method: "POST" });
    setActiveJobId(null);
    setJobStatus(null);
  };

  const handleReset = () => {
    setFiles([]);
    setCsvContent("");
    setPreviewRows([]);
    setParsedRows([]);
    setActiveJobId(null);
    setJobStatus(null);
  };

  const isJobDone = jobStatus?.status === "COMPLETED" || jobStatus?.status === "FAILED";
  const progress =
    jobStatus && jobStatus.totalRows > 0
      ? Math.round((jobStatus.processedRows / jobStatus.totalRows) * 100)
      : 0;

  const jobRows = recentJobs.map((j) => [
    j.fileName,
    <Badge
      key={j.id}
      tone={j.status === "COMPLETED" ? "success" : j.status === "FAILED" ? "critical" : "attention"}
    >
      {j.status}
    </Badge>,
    `${j.successCount}/${j.totalRows}`,
    j.completedAt ? new Date(j.completedAt).toLocaleString() : "—",
  ]);

  return (
    <Page
      title="Bulk Import"
      subtitle="Upload a CSV file to create multiple redirects at once"
      secondaryActions={[
        { content: "Download template", url: "/api/export?template=true", target: "_blank" },
      ]}
    >
      <Layout>
        <Layout.Section>
          <BlockStack gap="400">
            {(actionData as any)?.error && (
              <Banner tone="critical">{(actionData as any).error}</Banner>
            )}

            {/* In-progress job */}
            {activeJobId && !isJobDone && (
              <Card>
                <BlockStack gap="300">
                  <InlineStack align="space-between" blockAlign="center">
                    <Text as="p" variant="bodyMd">Importing redirects to Shopify…</Text>
                    <Text as="span" variant="bodySm" tone="subdued">
                      {jobStatus
                        ? `${jobStatus.processedRows} / ${jobStatus.totalRows}`
                        : "Starting…"}
                    </Text>
                  </InlineStack>
                  <ProgressBar progress={progress} tone="primary" />
                </BlockStack>
              </Card>
            )}

            {/* Completed job result */}
            {isJobDone && jobStatus && (
              <Banner
                tone={
                  jobStatus.errorCount === 0
                    ? "success"
                    : jobStatus.successCount === 0
                    ? "critical"
                    : "warning"
                }
              >
                <BlockStack gap="200">
                  <Text as="p">
                    Import complete: <strong>{jobStatus.successCount}</strong> created,{" "}
                    <strong>{jobStatus.errorCount}</strong> failed out of{" "}
                    <strong>{jobStatus.totalRows}</strong> rows.
                  </Text>
                  {jobStatus.errors.length > 0 && (
                    <>
                      <Text as="p" fontWeight="semibold">Errors (first 50):</Text>
                      <List>
                        {jobStatus.errors.map((e, i) => <List.Item key={i}>{e}</List.Item>)}
                      </List>
                    </>
                  )}
                </BlockStack>
              </Banner>
            )}

            <Card>
              <BlockStack gap="400">
                <Text as="h2" variant="headingMd">Upload CSV File</Text>
                <Text as="p" variant="bodySm" tone="subdued">
                  Supported columns: <code>source_path</code>, <code>target_path</code>,{" "}
                  <code>redirect_type</code> (301 or 302). Also supports Shopify's native
                  redirect export format.
                </Text>

                <DropZone accept=".csv,text/csv" type="file" onDrop={handleDrop} allowMultiple={false}>
                  {files.length === 0 ? (
                    <DropZone.FileUpload actionTitle="Add CSV file" actionHint="or drop file to upload" />
                  ) : (
                    <InlineStack gap="400" blockAlign="center">
                      <Thumbnail size="small" alt={files[0].name} source={NoteIcon as any} />
                      <BlockStack gap="100">
                        <Text as="span" variant="bodyMd">{files[0].name}</Text>
                        <Text as="span" variant="bodySm" tone="subdued">
                          {parsedRows.length} rows detected
                        </Text>
                      </BlockStack>
                    </InlineStack>
                  )}
                </DropZone>

                {rejectedFiles.length > 0 && (
                  <Banner tone="critical">
                    {rejectedFiles.map((r) => (
                      <Text key={r.file.name} as="p">{r.file.name}: {r.message}</Text>
                    ))}
                  </Banner>
                )}
              </BlockStack>
            </Card>

            {previewRows.length > 0 && (
              <Card>
                <BlockStack gap="400">
                  <InlineStack align="space-between" blockAlign="center">
                    <Text as="h2" variant="headingMd">Preview (first 10 rows)</Text>
                    <Badge tone="info">{`${parsedRows.length} total rows`}</Badge>
                  </InlineStack>
                  <DataTable
                    columnContentTypes={previewRows[0].map(() => "text" as const)}
                    headings={previewRows[0]}
                    rows={previewRows.slice(1)}
                    truncate
                  />
                  <InlineStack gap="300">
                    <Button
                      variant="primary"
                      onClick={handleImport}
                      loading={isStarting}
                      disabled={parsedRows.length === 0 || (!!activeJobId && !isJobDone)}
                    >
                      {`Import ${parsedRows.length} redirect${parsedRows.length !== 1 ? "s" : ""}`}
                    </Button>
                    <Button onClick={handleReset}>Clear</Button>
                  </InlineStack>
                </BlockStack>
              </Card>
            )}
          </BlockStack>
        </Layout.Section>

        <Layout.Section variant="oneThird">
          <BlockStack gap="400">
            <Card>
              <BlockStack gap="300">
                <Text as="h2" variant="headingMd">CSV Format</Text>
                <Text as="p" variant="bodySm" tone="subdued">Required columns:</Text>
                <List>
                  <List.Item><code>source_path</code> — the old URL (must start with /)</List.Item>
                  <List.Item><code>target_path</code> — the new URL</List.Item>
                  <List.Item><code>redirect_type</code> — 301 or 302 (optional, defaults to 301)</List.Item>
                </List>
                <Box background="bg-fill-secondary" padding="300" borderRadius="200">
                  <Text as="p" variant="bodySm">
                    source_path,target_path,redirect_type<br />
                    /old-page,/new-page,301<br />
                    /blog/old-post,/blog/new-post,301
                  </Text>
                </Box>
              </BlockStack>
            </Card>

            {recentJobs.length > 0 && (
              <Card>
                <BlockStack gap="300">
                  <Text as="h2" variant="headingMd">Recent Imports</Text>
                  <DataTable
                    columnContentTypes={["text", "text", "text", "text"]}
                    headings={["File", "Status", "Imported", "Date"]}
                    rows={jobRows}
                    truncate
                  />
                </BlockStack>
              </Card>
            )}
          </BlockStack>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
