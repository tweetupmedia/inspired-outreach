// Apollo REST client. People search costs 0 credits; enrichment costs credits and
// is only ever called from an approved Approval (see approvals.ts).
const BASE = "https://api.apollo.io/api/v1";

export type ApolloPerson = {
  id: string;
  first_name?: string;
  last_name?: string;
  last_name_obfuscated?: string;
  title?: string;
  email?: string;
  email_status?: string;
  linkedin_url?: string;
};

function key() {
  const k = process.env.APOLLO_API_KEY;
  if (!k) throw new Error("APOLLO_API_KEY is not set");
  return k;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Cache-Control": "no-cache", "x-api-key": key() },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Apollo ${path} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

export function apolloConfigured() {
  return Boolean(process.env.APOLLO_API_KEY);
}

/** Free search: people at a domain with the given titles. */
export async function searchPeople(domain: string, titles: string[], perPage = 10) {
  const data = await post<{ people?: ApolloPerson[] }>("/mixed_people/api_search", {
    q_organization_domains_list: [domain],
    person_titles: titles,
    per_page: perPage,
  });
  return data.people ?? [];
}

/** Paid: reveals email for one person (Apollo credits). Call only after approval. */
export async function enrichPerson(apolloId: string) {
  const data = await post<{ person?: ApolloPerson }>("/people/match", { id: apolloId, reveal_personal_emails: false });
  return data.person ?? null;
}
