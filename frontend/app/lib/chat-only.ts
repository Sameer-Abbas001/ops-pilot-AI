export const chatOnlyPath = "/api/demo/chat";

export function isChatOnlyEnabled() {
  return process.env.NEXT_PUBLIC_CHAT_ONLY === "true";
}
