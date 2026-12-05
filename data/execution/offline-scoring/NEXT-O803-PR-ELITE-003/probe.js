function checkpointGate() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return {wait, release};
}
const settleTurn = () => new Promise(resolve => setImmediate(resolve));

async function observeBankDelivery(caseName) {
  const bank = new BankService([["A", 10], ["B", 0]]);
  if (caseName === "replay") {
    bank.transfer("A", "B", 3);
    bank.withdraw("B", 1);
    const received = [];
    bank.watch(1, event => received.push(event));
    bank.deposit("A", 2);
    return { watermark: await bank.checkpoint(), received, balances: [...bank.accounts.values()] };
  }
  if (caseName === "isolated-subscribers") {
    const gate = checkpointGate(), slow = [], fast = [];
    bank.watch(0, async event => {
      slow.push(event.seq);
      if (event.seq === 1) await gate.wait;
    });
    bank.watch(0, event => fast.push(event.seq));
    bank.deposit("A", 1);
    bank.deposit("B", 1);
    await settleTurn();
    const before = [slow.slice(), fast.slice()];
    gate.release();
    return { before, watermark: await bank.checkpoint(), slow, fast };
  }
  if (caseName === "bounded-watermark") {
    const first = checkpointGate(), second = checkpointGate(), state = [];
    bank.watch(0, event => event.seq === 1 ? first.wait : second.wait);
    bank.deposit("A", 1);
    const mark = bank.checkpoint().then(seq => state.push(seq));
    bank.deposit("B", 1);
    await settleTurn();
    const before = state.slice();
    first.release();
    await settleTurn();
    const between = state.slice();
    second.release();
    await mark;
    return {before, between, finalWatermark: await bank.checkpoint()};
  }
  if (caseName === "new-subscriber") {
    const oldGate = checkpointGate(), newGate = checkpointGate(), exports = [], newCalls = [];
    bank.watch(0, () => oldGate.wait);
    bank.deposit("A", 1);
    const mark = bank.checkpoint().then(seq => exports.push(seq));
    bank.watch(0, event => { newCalls.push(event.seq); return newGate.wait; });
    oldGate.release();
    await settleTurn();
    const beforeNewFinished = exports.slice();
    newGate.release();
    await mark;
    return {beforeNewFinished, newCalls, last: await bank.checkpoint()};
  }
  if (caseName === "external-stop") {
    const gate = checkpointGate(), delivered = [], exports = [];
    const stop = bank.watch(0, async event => {
      await gate.wait;
      delivered.push(event.seq);
    });
    bank.deposit("A", 1);
    const mark = bank.checkpoint().then(seq => exports.push([seq, delivered.slice()]));
    await settleTurn();
    stop();
    stop();
    bank.deposit("B", 1);
    const later = await bank.checkpoint();
    await settleTurn();
    const before = exports.slice();
    gate.release();
    await mark;
    return {before, exports, later, delivered, balance: bank.getBalance("B")};
  }
  if (caseName === "stop-during-reentrant-consumption") {
    const first = checkpointGate(), delivered = [], exported = [], peer = [];
    const stop = bank.watch(0, async event => {
      stop();
      bank.transfer("A", "B", 4);
      await first.wait;
      delivered.push(event);
    });
    bank.watch(0, event => peer.push(event.seq));
    bank.deposit("A", 2);
    const barrier = bank.checkpoint().then(seq => exported.push([seq, delivered.slice()]));
    await settleTurn();
    const before = exported.slice();
    first.release();
    await barrier;
    return {before, exported, peer, balance: bank.getBalance("A"), last: await bank.checkpoint()};
  }
  if (caseName === "cancel-unstarted-and-rewatch") {
    const calls = [], both = event => calls.push(event.seq);
    const stop = bank.watch(0, both);
    bank.createAccount("C", 2);
    const mark = bank.checkpoint();
    stop();
    bank.watch(0, both);
    return {first: await mark, last: await bank.checkpoint(), calls, amount: bank.getBalance("C")};
  }
  if (caseName === "rejection-and-detached-postings") {
    const damaged = [], intact = [];
    bank.watch(0, event => {
      event.postings[0][2] = 999;
      damaged.push(event.postings[0][2]);
      return Promise.reject(new Error("local reconciler unavailable"));
    });
    bank.watch(0, event => intact.push(event));
    bank.transfer("A", "A", 900);
    bank.deposit("A", 0);
    try { bank.withdraw("B", 1); } catch {}
    bank.transfer("A", "B", 3);
    bank.deposit("B", 1);
    return {last: await bank.checkpoint(), damaged, intact, balance: bank.getBalance("B")};
  }
}
