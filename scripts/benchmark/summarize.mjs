// Offline analysis of sanitized results. No API, credentials or database required.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const [load, flow] = process.argv.slice(2).map(f=>JSON.parse(readFileSync(f,'utf8')))
for (const run of [load,flow]) {
  assert.ok(run.completed && run.cleaned && run.ai==='disabled' && run.providerAttempts===0)
}
assert.equal(load.commit,flow.commit)
function describe(values) {
  const v = values.toSorted((a,b)=>a-b), n = v.length
  assert.ok(n && v.every(x=>Number.isFinite(x) && x>=0))
  function percentile(q) {
    const pos = q*(n-1), lo = Math.floor(pos)
    return v[lo] + (v[Math.ceil(pos)]-v[lo])*(pos-lo)
  }
  return { n, mean:v.reduce((a,b)=>a+b,0)/n, median:percentile(.5), p95:percentile(.95) }
}
function summarize(stages) {
  const rows = stages.flatMap(stage=>stage.samples)
  return { ...describe(rows.map(r=>r[2])), rps:1000*rows.length/stages.reduce((a,s)=>a+s.elapsed,0),
    errors:rows.filter(([method,status])=>status!==(method==='GET'?200:201)).length }
}
const measured = load.stages.filter(stage=>stage.name!=='warmup')
for (const s of measured) {
  const summary = summarize([s])
  assert.equal(summary.n,s.all.n)
  assert.equal(summary.errors,s.failures)
  console.log(s.name,summary)
}
console.log('Pooled HTTP', summarize(measured))
const { races, quality, comparison, recovery } = flow
for (const size of [5,20]) {
  const batch = races.unique.filter(b=>b.size===size).flatMap(b=>b.samples)
  assert.ok(batch.every(([code])=>code===201))
  console.log('Burst',size,describe(batch.map(s=>s[1])))
}
for (const [key,requests] of Object.entries({duplicate:races.duplicate.flat(),changed:races.changed,
  claims:races.claims.flat(),confirm:races.confirm})) {
  const counts = {}
  for (const [code] of requests) counts[code]=(counts[code]??0)+1
  console.log(key,counts,describe(requests.map(r=>r[1])))
}
console.log('Stored',races.rows,'impacts',races.impacts,'notices',races.notifications)
const pairs = {tp:0,fp:0,fn:0,tn:0}
for (const [i,left] of quality.labels.entries()) {
  for (const right of quality.labels.slice(i+1)) {
    const matched = name=>left[name]!==null && left[name]===right[name]
    pairs[matched('truth') ? matched('predicted')?'tp':'fn' : matched('predicted')?'fp':'tn']++
  }
}
assert.deepEqual(pairs,quality.pairs)
console.log('Grouping',pairs,'candidates',quality.candidates,'correct categories',quality.correct)
const jobs = [load.jobs,races.jobs,quality.jobs,...comparison.map(c=>c.jobs)]
for (const j of jobs.concat(recovery.jobs)) {
  assert.equal(j.total,j.tickets)
  assert.equal(j.rules,j.done)
  assert.equal(j.done+j.failed,j.total)
}
console.log('Routine jobs',describe(jobs.flatMap(j=>j.latency)),{
  failed:jobs.reduce((n,j)=>n+j.failed,0), review:jobs.reduce((n,j)=>n+j.review,0),
  retries:jobs.flatMap(j=>j.attempts).filter(x=>x>1).length })
console.log('Injected faults',recovery.jobs.summary,describe(recovery.expired.map(r=>r.ms)),recovery.retryMs)
console.log('Candidate detection',describe(comparison.flatMap(row=>row.detection)))
function staff(grouped) {
  const runs = comparison.filter(r=>r.grouped===grouped)
  assert.equal(runs.length,3)
  for (const row of runs) {
    assert.equal(row.waiting,30)
    assert.equal(row.resolved,30)
    assert.ok(row.staff.concat(row.feedback).every(([status])=>status===200))
  }
  return { actions:runs.flatMap(r=>r.staff).length, feedback:runs.flatMap(r=>r.feedback).length,
    medianMs:describe(runs.map(r=>r.staffMs)).median, ms:runs.map(r=>r.staffMs) }
}
const baseline=staff(false), grouped=staff(true)
console.log({baseline,grouped,staffRequestReduction:1-grouped.actions/baseline.actions,
  scriptedDurationReduction:1-grouped.medianMs/baseline.medianMs})
