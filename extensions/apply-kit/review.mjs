export function jobLink(raw) {
  const url = new URL(raw);
  if (!/^(www\.)?linkedin\.com$/i.test(url.hostname)) return raw;
  const id =
    url.pathname.match(/^\/jobs\/view\/(?:[^/]*-)?(\d+)(?:\/|$)/)?.[1] ||
    url.searchParams.get("currentJobId") ||
    url.searchParams.get("jobId");
  return /^\d+$/.test(id || "")
    ? "https://www.linkedin.com/jobs/view/" + id + "/"
    : "";
}

export function pauseReason(observations, intended = {}) {
  if (observations.some((o) => o.limited))
    return "Rate limit detected. Stop and check for a receipt before retrying from the original job link.";
  if (intended.checkReceipt)
    return "Check for an existing receipt before trying again. If confirmed, record the application instead.";
  if (observations.some((o) => o.pending))
    return "Upload in progress. Wait for it to finish, then rescan.";
  const files = observations.flatMap((o) => o.resumes || []);
  if (
    intended.filename &&
    files.length &&
    (files.length !== 1 ||
      files[0].filename !== intended.filename ||
      (intended.date && files[0].date && files[0].date !== intended.date))
  )
    return "Résumé mismatch. Check the selected file and upload date on this form, then rescan.";
  return "";
}
