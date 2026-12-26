process.env.DB_PATH = ":memory:";
// Never write fixture data to the application's actual database.
delete process.env.DATABASE_URL;
delete process.env.REQUIRE_POSTGRES;
if (process.env.TEST_DATABASE_URL)
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.PORT = "0";
process.env.FAST = "1";
const { server } = await import("./server.js");
export const url = "http://127.0.0.1:" + server.address().port;
export const close = () => server.close();
export async function api(path, body, token) {
  const res = await fetch(url + "/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify(body ?? undefined),
  });
  if (!res.ok) throw Error(await res.text());
  return path === "chat"
    ? (await res.text()).trim().split("\n").map(JSON.parse)
    : res.json();
}
