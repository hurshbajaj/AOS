import { AUTOSAVE_MS, saver } from "../src/orbital/instances.js";

let fails = 0;
const check = (name, cond, detail = "") => {
  if (cond) { console.log(`  ok   ${name}${detail && "  " + detail}`); }
  else { console.log(`  FAIL ${name}  ${detail}`); fails++; }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const writes = [];
let answer = () => Promise.resolve({});

globalThis.fetch = async (path, options) => {
  const body = JSON.parse(options.body);
  writes.push({ path, state: body.state });
  return answer();
};

const ok = () => Promise.resolve({ ok: true, json: async () => ({}) });
const refuse = () => Promise.resolve({ ok: false, status: 500, json: async () => ({ error: "nope" }) });

{
  writes.length = 0;
  answer = ok;
  const keep = saver({ after: 20 });
  keep.touch("a", { n: 1 });
  check("a touch marks the console dirty", keep.pending === "a");
  check("and writes nothing straight away", writes.length === 0);
  await sleep(60);
  check("the debounce writes it on its own", writes.length === 1, `${writes.length} write(s)`);
  check("what reached the server is what was touched", writes[0]?.state?.n === 1);
  check("and the console goes clean once written", keep.pending === null);
}

{
  writes.length = 0;
  answer = ok;
  const keep = saver({ after: 20 });
  keep.touch("a", { n: 1 });
  await sleep(10);
  keep.touch("a", { n: 2 });
  await sleep(10);
  keep.touch("a", { n: 3 });
  await sleep(60);
  check("rapid edits collapse into one write", writes.length === 1, `${writes.length} write(s)`);
  check("and the last edit is the one that lands", writes[0]?.state?.n === 3);
}

{
  writes.length = 0;
  answer = ok;
  const keep = saver({ after: 20 });
  keep.touch("a", { n: 1 });
  keep.clear();
  await sleep(60);
  check("clearing cancels the pending write", writes.length === 0, `${writes.length} write(s)`);
  check("and nothing is left dirty", keep.pending === null);
}

{
  writes.length = 0;
  let release;
  answer = () => new Promise((resolve) => { release = () => resolve({ ok: true, json: async () => ({}) }); });
  const keep = saver({ after: 5 });
  keep.touch("a", { n: 1 });
  await sleep(30);
  check("the first write is in flight", writes.length === 1);
  keep.touch("a", { n: 2 });
  answer = ok;
  release();
  await sleep(60);
  check("an edit made mid-write is not stranded", writes.length === 2, `${writes.length} write(s)`);
  check("the stranded edit is the one that follows", writes[1]?.state?.n === 2);
  check("and the console ends clean", keep.pending === null);
}

{
  writes.length = 0;
  answer = ok;
  const seen = [];
  const keep = saver({ after: 5, onWrite: (state) => seen.push(state) });
  keep.touch("a", { n: 1 });
  await sleep(40);
  check("onWrite is handed the state that was written", seen[0]?.n === 1);
  check("not whatever is live when the write lands", seen.length === 1);
}

{
  writes.length = 0;
  answer = refuse;
  const keep = saver({ after: 5 });
  keep.touch("a", { n: 1 });
  await sleep(60);
  check("a refused write leaves the console dirty", keep.pending === "a");
  check("and it is tried once, not in a loop", writes.length === 1, `${writes.length} write(s)`);
  await sleep(60);
  check("still not retrying on its own", writes.length === 1, `${writes.length} write(s)`);
  answer = ok;
  await keep.save("a", { n: 1 });
  check("and an explicit save afterwards clears it", keep.pending === null);
}

{
  writes.length = 0;
  answer = ok;
  const keep = saver({ after: 20 });
  await keep.save("a", { n: 9 });
  check("an explicit save writes at once", writes.length === 1);
  await sleep(60);
  check("and does not write twice", writes.length === 1, `${writes.length} write(s)`);
}

check("the autosave interval is a sane default", AUTOSAVE_MS >= 500 && AUTOSAVE_MS <= 5000, `${AUTOSAVE_MS} ms`);

console.log(fails ? `\n${fails} FAILURE(S)` : "\nall green");process.exit(fails ? 1 : 0);
