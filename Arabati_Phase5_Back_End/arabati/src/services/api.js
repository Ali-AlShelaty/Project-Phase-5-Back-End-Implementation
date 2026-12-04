import { endpoints } from "./endpoints.js";

async function jsonRequest(path, options) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      credentials: "same-origin",
      cache: "no-store",
      ...options,
    });
  } catch {
    throw new Error("Unable to reach Arabati. Check your connection and try again.");
  }

  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.state) {
    const error = new Error(data?.message || "Arabati could not complete this request. Try again.");
    error.status = response.status;
    error.fields = data?.fields || {};
    throw error;
  }
  return data;
}

export const loadState = () => jsonRequest("/state");

export function sendAction(type, payload = {}) {
  const [method, template] = endpoints[type];
  const body = { ...payload };
  const path = template.replace(/:(\w+)/g, (_, key) => {
    const value = body[key];
    delete body[key];
    return encodeURIComponent(value);
  });
  return jsonRequest(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
