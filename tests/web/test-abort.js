import test from 'tape-six';

import fork from '../../src/web/fork.js';
import route from '../../src/web/route.js';
import filter from '../../src/web/filter.js';

const factories = [
  ['fork', outputs => fork(outputs)],
  ['route', outputs => route(outputs, {pick: () => 0})],
  ['filter', outputs => filter(outputs, {predicates: outputs.map(() => () => true)})]
];

for (const [name, make] of factories) {
  test(`${name} (web): abort reaches every sink and waits for cleanup`, async t => {
    const reason = new Error('cancelled');
    const reasons = [];
    let finish;
    const cleanup = new Promise(resolve => {
      finish = resolve;
    });
    const outputs = [0, 1].map(
      index =>
        new WritableStream({
          abort(value) {
            reasons[index] = value;
            return cleanup;
          }
        })
    );
    const combined = make(outputs);
    let settled = false;
    const aborted = combined.abort(reason).then(() => {
      settled = true;
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    t.deepEqual(reasons, [reason, reason]);
    t.notOk(settled, 'abort waits for downstream cleanup');
    finish();
    await aborted;
    t.ok(settled);
  });

  test(`${name} (web): a source error aborts downstream with the original reason`, async t => {
    const reason = new Error('source failed');
    const reasons = [];
    const outputs = [0, 1].map(
      index =>
        new WritableStream({
          abort(value) {
            reasons[index] = value;
          }
        })
    );
    const source = new ReadableStream({
      start(controller) {
        controller.error(reason);
      }
    });
    t.equal(await t.rejects(source.pipeTo(make(outputs))), reason);
    t.deepEqual(reasons, [reason, reason]);
  });

  test(`${name} (web): an unavailable or failing sink does not prevent other aborts`, async t => {
    const reason = new Error('cancelled');
    const reasons = [];
    const locked = new WritableStream({
      abort() {
        t.fail('must not abort a writer owned by another caller');
      }
    });
    const writer = locked.getWriter();
    const outputs = [
      locked,
      ...[0, 1].map(
        index =>
          new WritableStream({
            abort(value) {
              reasons[index] = value;
              if (!index) throw new Error('cleanup failed');
            }
          })
      )
    ];
    await make(outputs).abort(reason);
    t.deepEqual(reasons, [reason, reason]);
    writer.releaseLock();
  });
}
