export const priorities = ["Action needed", "Review", "Receipts"] as const;
type Message = { category: string; subject: string };

export function priority(message: Message) {
  if (
    ["Interview", "OA", "Offer", "Documents requested"].includes(
      message.category,
    ) ||
    /\b(action required|response required|please schedule|interview invitation|submit by|coding assessment|offer letter)\b/i.test(
      message.subject,
    )
  )
    return priorities[0];
  return message.category === "Application received"
    ? priorities[2]
    : priorities[1];
}

// Preserve the API's newest-first order within each priority.
export function ranked<T extends Message>(messages: T[] = []) {
  return [...messages].sort(
    (a, b) => priorities.indexOf(priority(a)) - priorities.indexOf(priority(b)),
  );
}
