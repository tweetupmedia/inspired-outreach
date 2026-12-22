import { headers } from "next/headers";

/** Name of the signed-in rep (the Basic auth user name), for approval records. */
export async function currentUser() {
  const h = (await headers()).get("authorization") ?? "";
  const [scheme, encoded] = h.split(" ");
  if (scheme === "Basic" && encoded) {
    const [user] = Buffer.from(encoded, "base64").toString().split(":");
    if (user) return user;
  }
  return "rep";
}
