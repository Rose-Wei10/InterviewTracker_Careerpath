export function frameInfo() {
  const roots = [document];
  for (let i = 0; i < roots.length; i++)
    for (const el of roots[i].querySelectorAll("*"))
      if (el.shadowRoot) roots.push(el.shadowRoot);
  const controls = "input,select,textarea,iframe,[role=combobox]";
  if (!globalThis.careerpathFormObserver) {
    globalThis.careerpathFormRevision = 0;
    globalThis.careerpathFormObserver = new MutationObserver((records) => {
      if (
        records.some((record) =>
          [...record.addedNodes, ...record.removedNodes].some(
            (node) =>
              node.nodeType === 1 &&
              (node.matches(controls) || node.querySelector(controls)),
          ),
        )
      )
        globalThis.careerpathFormRevision++;
    });
  }
  for (const root of roots)
    globalThis.careerpathFormObserver.observe(root, {
      childList: true,
      subtree: true,
    });
  const fields = roots.flatMap((root) => [
    ...root.querySelectorAll("input,select,textarea,[role=combobox]"),
  ]);
  const visibleFields = fields.filter(
    (el) =>
      el.getClientRects().length &&
      !el.closest("header,nav,[hidden],[aria-hidden=true]") &&
      !/^(hidden|submit|button|reset)$/.test(el.type),
  );
  const receipt = roots
    .flatMap((root) => [
      ...root.querySelectorAll("h1,h2,p,[role=status],[role=alert]"),
    ])
    .find(
      (el) =>
        el.getClientRects().length &&
        el.textContent.trim().length <= 800 &&
        /(?:your application (?:has been |was |is )?(?:successfully )?(?:submitted|received)|thank you for applying|application submitted successfully|successfully applied)/i.test(
          el.textContent,
        ),
    );
  const visible = (el) =>
    el.getClientRects().length && !el.closest("[hidden],[aria-hidden=true]");
  const status = roots
    .flatMap((root) => [
      ...root.querySelectorAll(
        "h1,h2,p,[role=status],[role=alert],progress,[role=progressbar]",
      ),
    ])
    .filter(visible);
  const limited = status.some((el) =>
    /too many requests|rate limit exceeded|application limit reached|daily (?:application|easy apply) limit/i.test(
      el.textContent,
    ),
  );
  const pending =
    status.some(
      (el) =>
        /\b(uploading|processing (?:your )?(?:file|resume|résumé))\b/i.test(
          el.textContent,
        ) ||
        (el.matches("progress,[role=progressbar]") &&
          /upload/i.test(el.getAttribute("aria-label") || "") &&
          (el.tagName === "PROGRESS"
            ? el.position < 1
            : !el.hasAttribute("aria-valuenow") ||
              Number(el.getAttribute("aria-valuenow")) <
                Number(el.getAttribute("aria-valuemax") || 100))),
    ) ||
    fields.some((el) => el.type === "file" && el.closest("[aria-busy=true]"));
  const resumes = [];
  const nativeFiles = fields
    .filter(
      (el) =>
        el.type === "file" &&
        /r[eé]sum[eé]|\bcv\b/i.test(
          [
            el.name,
            el.id,
            el.getAttribute("aria-label"),
            ...[...(el.labels || [])].map((l) => l.textContent),
          ].join(" "),
        ),
    )
    .flatMap((el) =>
      [...(el.files || [])].map((file) => ({
        filename: file.name,
        date: "",
        native: true,
      })),
    );
  for (const root of roots) {
    const selected = root.querySelectorAll(
      "input[type=radio]:checked,[aria-checked=true],[aria-selected=true],[data-selected=true]",
    );
    const areas = [...selected].flatMap((el) => [
      ...(el.labels || []),
      el.closest("li,article,[class*=resume],label"),
    ]);
    for (const heading of root.querySelectorAll(
      "h2,h3,h4,legend,dt,[class*=resume],[class*=document-card]",
    )) {
      if (
        !visible(heading) ||
        !/r[eé]sum[eé]|\bcv\b/i.test(heading.textContent)
      )
        continue;
      const block =
        heading.closest("section,fieldset,li,article,dl") ||
        heading.parentElement;
      if (block && !block.querySelector("[role=radio],input[type=radio]"))
        areas.push(block);
    }
    for (const area of areas) {
      if (!area || !visible(area)) continue;
      const content = area.innerText || area.textContent;
      const files = content.match(/[^\n<>]{1,180}\.(?:pdf|docx?)\b/gi);
      if (files?.length !== 1) continue;
      const filename = files[0]
        .replace(/^(?:selected |uploaded )?(?:résumé|resume|cv)\s*:\s*/i, "")
        .trim();
      const date =
        content.match(
          /(?:uploaded|added)(?: on)?\s*:?\s*([^\n·|]{1,40})/i,
        )?.[1] ||
        area.querySelector("time")?.textContent ||
        content.match(
          /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2},? \d{4}\b/i,
        )?.[0] ||
        "";
      if (
        !resumes.some(
          (item) => item.filename === filename && item.date === date,
        )
      )
        resumes.push({ filename, date });
    }
  }
  return {
    limited,
    pending,
    resumes: resumes.length ? resumes : nativeFiles,
    fieldSignature: JSON.stringify([
      limited,
      pending,
      resumes,
      fields.map((el) => [
        el.type === "file" ? el.files?.[0]?.name : undefined,
        !!el.getClientRects().length,
        el.tagName,
        el.type,
        el.id,
        el.name,
        el.getAttribute("aria-label"),
        [...(el.labels || [])]
          .map((label) => label.textContent.slice(0, 180))
          .join(" "),
      ]),
    ]),
    visibleFieldCount: visibleFields.length,
    receiptCandidate: receipt?.textContent.trim().slice(0, 500) || "",
    url: location.href,
    revision: globalThis.careerpathFormRevision,
    embeds: roots
      .flatMap((root) => [...root.querySelectorAll("iframe[src]")])
      .filter((el) => el.getClientRects().length)
      .map((el) => el.src),
  };
}
export function cancelFrameScan(runId) {
  if (globalThis.careerpathScanRun === runId)
    globalThis.careerpathScanRun = null;
}
export function directForm(url) {
  try {
    const value = new URL(url);
    return value.protocol === "https:" &&
      !value.username &&
      !value.password &&
      !value.port &&
      ((["job-boards.greenhouse.io", "boards.greenhouse.io"].includes(
        value.hostname,
      ) &&
        /^\/(?:embed\/job_app\/?|[^/]+\/(?:jobs|job_app)\/[\w-]+\/?)$/.test(
          value.pathname,
        )) ||
        (value.hostname === "jobs.ashbyhq.com" &&
          /^\/[^/]+\/[a-f\d-]{36}(?:\/application)?\/?$/i.test(value.pathname)))
      ? value.href
      : null;
  } catch {
    return null;
  }
}
export async function scanFrames(
  api,
  { tabId, func, isCurrent, onProgress, runId = crypto.randomUUID() },
) {
  const started = Date.now(),
    progress = [],
    results = [];
  let frames = [];
  const bounded = async (promise, ms) => {
    let timer;
    try {
      return await Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error("Timed out")), Math.max(1, ms));
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  const cancel = () =>
    api.scripting
      .executeScript({
        target: { tabId, allFrames: true },
        func: cancelFrameScan,
        args: [runId],
      })
      .catch(() => {});
  try {
    frames = await bounded(
      api.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: frameInfo,
      }),
      Math.min(10000, 30000 - (Date.now() - started)),
    );
    if (!isCurrent()) return { results, progress };
    if (!frames.length)
      throw Error(
        "No permitted documents were returned. Open the extension on the application tab and retry.",
      );
    for (const frame of frames)
      progress.push({
        documentId: frame.documentId,
        url: frame.result.url,
        state: "waiting",
        limited: frame.result.limited,
        pending: frame.result.pending,
        resumes: frame.result.resumes,
        fieldSignature: frame.result.fieldSignature,
        visibleFieldCount: frame.result.visibleFieldCount,
      });
    const accessible = new Set(frames.map((frame) => frame.result.url));
    for (const url of new Set(frames.flatMap((frame) => frame.result.embeds)))
      if (/^https?:/.test(url) && !accessible.has(url))
        progress.push({
          url,
          embedded: true,
          state: "inaccessible",
          reason:
            "Frame access is not granted or the browser blocked this document.",
        });
    onProgress([...progress]);
    if (frames.some((frame) => frame.result.limited || frame.result.pending)) {
      for (const row of progress)
        if (row.state === "waiting") row.state = "paused";
      return { results, progress };
    }
    let index = 0;
    await Promise.all(
      [0, 1].map(async () => {
        while (index < frames.length && isCurrent()) {
          const frame = frames[index++],
            row = progress.find((item) => item.documentId === frame.documentId);
          const remaining = 30000 - (Date.now() - started);
          if (remaining <= 0) {
            row.state = "timed out";
            row.reason = "Overall 30-second scan deadline reached.";
            onProgress([...progress]);
            continue;
          }
          row.state = "scanning";
          onProgress([...progress]);
          try {
            const [response] = await bounded(
              api.scripting.executeScript({
                target: { tabId, documentIds: [frame.documentId] },
                func,
                args: [
                  null,
                  {
                    deadline:
                      Date.now() +
                      Math.max(1, Math.min(10000, remaining) - 250),
                    runId,
                  },
                ],
              }),
              Math.min(10000, remaining),
            );
            if (!isCurrent()) break;
            results.push(response);
            row.state = response.result.truncated ? "timed out" : "completed";
            row.revision = response.result.revision;
            if (response.result.truncated)
              row.reason =
                "Document exceeded its scan budget; partial results preserved.";
          } catch (error) {
            row.state =
              error.message === "Timed out" ? "timed out" : "inaccessible";
            row.reason = error.message;
            api.scripting
              .executeScript({
                target: { tabId, documentIds: [frame.documentId] },
                func: cancelFrameScan,
                args: [runId],
              })
              .catch(() => {});
          }
          onProgress([...progress]);
        }
      }),
    );
    if (!isCurrent()) void cancel();
    return { results, progress };
  } catch (error) {
    void cancel();
    throw Error(
      `${frames.length ? "Scan failed" : "Frame discovery failed"}: ${error.message}`,
    );
  }
}
