const CDP = "http://127.0.0.1:9222";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const version = await (await fetch(`${CDP}/json/version`)).json();
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
const events = [];
ws.onmessage = (msg) => {
  const data = JSON.parse(msg.data);
  if (data.id && pending.has(data.id)) {
    pending.get(data.id)(data.result);
    pending.delete(data.id);
  } else if (data.method) events.push(data);
};
const send = (method, params = {}, sessionId) =>
  new Promise((resolve) => {
    const msgId = ++id;
    pending.set(msgId, resolve);
    ws.send(JSON.stringify({ id: msgId, method, params, sessionId }));
  });

const { targetInfos } = await send("Target.getTargets");
for (const t of targetInfos) {
  if (t.type === "page") await send("Target.closeTarget", { targetId: t.targetId });
}
const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Network.enable", {}, sessionId);
await send("Page.enable", {}, sessionId);

const apiCalls = [];
const track = () => {
  for (const e of events.splice(0)) {
    if (e.method === "Network.requestWillBeSent") {
      const url = e.params.request.url;
      if (url.includes("/api/")) apiCalls.push(url.replace("http://localhost:3002", ""));
    }
  }
};
const evaluate = (expression) =>
  send("Runtime.evaluate", { expression, returnByValue: true }, sessionId).then(
    (r) => r?.result?.value,
  );
const click = (label) =>
  evaluate(`(() => {
    const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === ${JSON.stringify(label)});
    if (!b) return "button not found: " + ${JSON.stringify(label)};
    b.click();
    return "clicked " + ${JSON.stringify(label)};
  })()`);

await send("Page.navigate", { url: "http://localhost:3002/" }, sessionId);
await sleep(9000);
track();
const initialApi = apiCalls.filter((u) => u.startsWith("/api/run"));
const body = await evaluate("document.body.innerText.replace(/\\s+/g,' ')");
console.log("RUN_API_ON_LOAD_9S", JSON.stringify(initialApi));
console.log("HAS_TEAM", body.includes("TEAM STATUS"), "HAS_BA", body.includes("Atlas"), "HAS_SA", body.includes("Nova"));
console.log("HAS_BUTTONS", ["Follow Run", "Resume All", "Approve", "Reset", "+ New Agent"].every((b) => body.includes(b)));
console.log("HAS_TOKEN_DASH", body.includes("TOKENS USED"));

console.log(await click("Follow Run"));
await sleep(10000);
track();
console.log("RUN_API_AFTER_FOLLOW", JSON.stringify(apiCalls.filter((u) => u.startsWith("/api/run"))));
const followedBody = await evaluate("document.body.innerText.replace(/\\s+/g,' ')");
console.log("HAS_LIVE_RUN", followedBody.includes("Live Run"));
console.log("TOKEN_SNIPPET", (followedBody.match(/Tokens Used.{0,20}/) || [])[0]);
console.log("COST_SNIPPET", (followedBody.match(/ค่าใช้จ่ายจริง.{0,20}/) || [])[0]);
console.log("TEXT_TAIL", followedBody.slice(-500));
console.log("HAS_COST", followedBody.includes("ค่าใช้จ่ายจริง"), (followedBody.match(/ค่าใช้จ่ายจริง[^ ]* ?[^ ]*/) || [])[0]);
console.log("HAS_STAGES", /01-ba/.test(followedBody) && /02-sa/.test(followedBody));

ws.close();
process.exit(0);