import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { claim, finish } from '../../apps/api/dist/jobs/repository.js'
import { processOneJob } from '../../apps/api/dist/jobs/processor.js'
import { db, fixture, post, submit, working, local, stats, report, run, jobs } from './common.mjs'

const subjects = ['Internet stopped working', 'No internet at home', 'I cannot connect to the internet']
const confirmation = { reason:'Matching synthetic reports reviewed.', publicNote:'Checking broadband service.' }
const resolution = 'Broadband restored. Please verify your connection.'
const compact = ({ status, ms }) => [status, ms]
const codes = responses => responses.map(r=>r.status).sort()

async function races() {
  const { where, customers, agents, manager } = await fixture([20])
  const race = report.races = { unique:[], duplicate:[], changed:[], claims:[] }
  await working(where,async ()=>{
    for (const size of [5,20]) {
      for (let i=0; i<3; i++) {
        const start = performance.now()
        const batch = await Promise.all(customers.slice(0,size).map(c=>submit(c,subjects[i])))
        race.unique.push({ size, elapsed:performance.now()-start, samples:batch.map(compact) })
        assert.ok(batch.every(r=>r.status===201))
        assert.equal(new Set(batch.map(r=>r.data.id)).size,size)
      }
    }
    for (const customer of customers.slice(5,15)) {
      const key = randomUUID()
      const copies = await Promise.all(Array.from({length:5},()=>submit(customer,subjects[0],key)))
      race.duplicate.push(copies.map(compact))
      assert.deepEqual(codes(copies), [200,200,200,200,201])
      assert.equal(new Set(copies.map(r=>r.data.id)).size,1)
      const changed = await submit(customer,subjects[1],key)
      race.changed.push(compact(changed))
      assert.equal(changed.status,409)
      const id = copies[0].data.id
      const pair = await Promise.all(agents.map(a=>post(a,'tickets/'+id+'/claim')))
      race.claims.push(pair.map(compact))
      assert.deepEqual(codes(pair),[200,409])
      const winner = agents[pair.findIndex(r=>r.status===200)]
      assert.equal(await db.ticket.count({ where:{...where,id,assignedToId:winner.id} }),1)
    }
  })
  race.jobs = await jobs(where)
  race.rows = {
    submissions:await db.timelineEvent.count({where:{...where,eventType:'SUBMITTED'}}),
    keys:await db.idempotencyRequest.count({where}),
    claims:await db.auditEvent.count({where:{...where,action:'TICKET_CLAIMED'}}),
    candidates:await db.incident.count({where:{...where,status:'CANDIDATE'}}),
    links:await db.ticket.count({where:{...where,incidentId:{not:null}}})
  }
  assert.deepEqual(race.rows,{submissions:85,keys:85,claims:10,candidates:1,links:85})
  assert.equal(race.jobs.done,85)
  const incident = await db.incident.findFirstOrThrow({where})
  const confirm = ()=>post(manager,'incidents/'+incident.id+'/confirm',confirmation)
  const results = await Promise.all([confirm(),confirm(),confirm(),confirm(),confirm()])
  race.confirm = results.map(compact)
  race.impacts = await db.incidentImpact.count({where})
  race.notifications = await db.notification.count({where})
  assert.deepEqual(codes(results),[200,409,409,409,409])
  assert.equal(race.impacts,20)
  assert.equal(race.notifications,20)
}

async function comparison(pair, grouped) {
  const { where, customers, agents, manager } = await fixture(Array(10).fill(3))
  const row = { pair, grouped, intake:[], staff:[], feedback:[], detection:[] }
  report.comparison.push(row)
  const tickets = []
  await working(where,async ()=>{
    for (let i=0;i<30;i+=3) {
      const batch = await Promise.all(subjects.map((s,j)=>submit(customers[i+j],s)))
      row.intake.push(...batch.map(compact))
      assert.ok(batch.every(r=>r.status===201))
      tickets.push(...batch.map(r=>r.data.id))
    }
  })
  row.jobs = await jobs(where)
  const candidates = await db.incident.findMany({where:{...where,status:'CANDIDATE'}})
  assert.equal(candidates.length,10)
  for (const incident of candidates) {
    const linked = await db.ticket.findMany({where:{...where,incidentId:incident.id},orderBy:{createdAt:'asc'}})
    assert.equal(linked.length,3)
    assert.equal(new Set(linked.map(t=>t.customerId)).size,3)
    const event = await db.timelineEvent.findFirstOrThrow({where:{...where,incidentId:incident.id,eventType:'CANDIDATE_CREATED'}})
    row.detection.push(event.createdAt-linked[2].createdAt)
  }

  // Count successful HTTP mutations, excluding setup, review time, reads and customer feedback.
  async function action(actor,path,body) {
    const r = await post(actor,path,body)
    row.staff.push(compact(r))
    assert.equal(r.status,200)
  }
  const started = performance.now()
  if (grouped) {
    for (const incident of candidates) {
      const base = 'incidents/'+incident.id+'/'
      await action(manager,base+'confirm',confirmation)
      await action(manager,base+'investigate',{ publicNote:'Reviewing the broadband link.' })
      await action(manager,base+'resolve',{ resolutionNote:resolution })
    }
  } else {
    for (const id of tickets) {
      const base = 'tickets/'+id+'/'
      await action(agents[0],base+'claim')
      await action(agents[0],base+'start')
      await action(agents[0],base+'request-confirmation',{note:resolution})
    }
  }
  row.staffMs = performance.now()-started
  row.waiting = await db.ticket.count({where:{...where,status:'WAITING_CUSTOMER'}})
  assert.equal(row.waiting,30)
  for (const [i,id] of tickets.entries()) {
    const r = await post(customers[i],'me/tickets/'+id+'/confirm')
    row.feedback.push(compact(r))
    assert.equal(r.status,200)
  }
  row.resolved = await db.ticket.count({where:{...where,status:'RESOLVED'}})
  row.incidentsResolved = await db.incident.count({where:{...where,status:'RESOLVED'}})
  row.notices = await db.notification.count({where})
  assert.equal(row.resolved,30)
  assert.equal(row.incidentsResolved,grouped?10:0)
  console.log({pair,grouped,staff:row.staff.length,ms:row.staffMs,notices:row.notices})
}

// Authored synthetic ground truth, fixed before execution. Each row is one area.
// Shared rows describe one cause. Other rows describe independent issues by design.
const cases = [
  ['CONNECTIVITY', true, ...subjects],
  ['PERFORMANCE', true, 'Very slow browsing','Video keeps buffering','High latency today'],
  ['FACILITY', true, 'Elevator stuck upstairs','Broken lift on floor two','Broken elevator today'],
  ['DELIVERY', true, 'Delivery has halted','Parcel missing today','Shipment stuck in transit'],
  ['SERVICE_UNAVAILABLE', true, 'No water in building','Water outage today','Water service is down'],
  ['CONNECTIVITY', true, 'Broadband stopped working','No connection to broadband','Connection lost today'],
  ['PERFORMANCE', true, 'Buffering for hours','Slow speeds today','Packet loss since dawn'],
  ['FACILITY', true, 'Water leak in corridor','Plumbing leak upstairs','Water leak in stairwell'],
  ['CONNECTIVITY', false, 'No internet after unplugging router','Cannot connect with wrong password','No connection after cable damage'],
  ['CONNECTIVITY', true, 'No connection on broadband','Internet stopped working','Router lights red and sites unreachable'],
  ['CONNECTIVITY', false, 'No internet on the tablet','No connection on my phone','Cannot connect from laptop'],
  ['CONNECTIVITY', false, 'Internet stopped working','No internet after reset'],
  ['CONNECTIVITY', false, 'Cannot connect upstairs'],
  ['BILLING', false, 'Wrong invoice total','Requesting a refund','Charged for an extra month'],
  ['OTHER', false, 'Need help please','Something unusual happened','Please contact me']
]
async function quality() {
  const { customers, where } = await fixture(cases.map((c,i)=>i===10?1:c.length-2))
  const labels = [], ids = []
  let offset = 0
  await working(where,async ()=>{
    for (const [area,[category,shared,...texts]] of cases.entries()) {
      const responses = await Promise.all(texts.map((text,j)=>submit(customers[offset+(area===10?0:j)],text)))
      for (const r of responses) {
        assert.equal(r.status,201)
        ids.push(r.data.id)
        labels.push({area, category, truth:shared?area:null})
      }
      offset += area===10?1:texts.length
    }
  })
  const predictions = await db.ticket.findMany({ where, select:{ id:true, category:true, incidentId:true, needsReview:true } })
  const groups = new Map()
  for (const [i,id] of ids.entries()) {
    const row = predictions.find(r=>r.id===id)
    if (row.incidentId && !groups.has(row.incidentId)) groups.set(row.incidentId,groups.size)
    Object.assign(labels[i],{ predicted:groups.get(row.incidentId)??null, observed:row.category, review:row.needsReview })
  }
  const pairs = { tp:0,fp:0,fn:0,tn:0 }
  for (const [i,a] of labels.entries()) for (const b of labels.slice(i+1)) {
    const same = a.truth !== null && a.truth===b.truth
    const grouped = a.predicted !== null && a.predicted===b.predicted
    pairs[same ? (grouped?'tp':'fn') : (grouped?'fp':'tn')]++
  }
  const {tp,fp,fn} = pairs
  report.quality = { labels, pairs, candidates:groups.size, jobs:await jobs(where),
    precision:tp/(tp+fp), recall:tp/(tp+fn), f1:2*tp/(2*tp+fp+fn),
    correct:labels.filter(l=>l.category===l.observed).length }
  console.log({pairs,candidates:groups.size,correct:report.quality.correct})
}

async function recovery() {
  const { where, customers } = await fixture([5])
  const tenant = where.organizationId
  const recovery = report.recovery = { expired:[] }
  for (const c of customers) {
    assert.equal((await submit(c,'My invoice is missing')).status,201)
    const abandoned = await claim(db,60000,tenant)
    // Advance only our own synthetic lease. No global clock change.
    await db.job.update({where:{...where,id:abandoned.id},data:{leaseUntil:new Date(0)}})
    const start = performance.now()
    const results = await Promise.all([0,1].map(()=>processOneJob(db,local,60000,tenant)))
    const ms = performance.now()-start
    const stale = await finish(db,abandoned,await local('No internet'))
    recovery.expired.push({ms, winners:results.filter(Boolean).length, staleAccepted:stale})
    assert.equal(results.filter(Boolean).length,1)
    assert.equal(stale,false)
  }
  const ticket = await submit(customers[0],'Duplicate invoice today')
  assert.equal(ticket.status,201)
  await processOneJob(db,async ()=>{ throw new Error('Deliberate transient benchmark failure') },60000,tenant)
  const queued = await db.job.findFirstOrThrow({where:{...where,ticketId:ticket.data.id}})
  assert.equal(queued.status,'PENDING')
  recovery.delayMs = queued.availableAt-queued.updatedAt
  const start = performance.now()
  while (!await processOneJob(db,local,60000,tenant)) {
    assert.ok(performance.now()-start<12000)
    await wait(100)
  }
  recovery.retryMs = performance.now()-start
  recovery.jobs = await jobs(where)
  recovery.classifications = await db.auditEvent.count({where:{...where,action:'TICKET_CLASSIFIED'}})
  assert.equal(recovery.classifications,6)
  assert.equal(recovery.jobs.done,6)
  assert.ok(recovery.jobs.attempts.every(n=>n===2))
}

await run('workflow',async ()=>{
  await races()
  await quality()
  await recovery()
  report.comparison = []
  for (let pair=1;pair<=3;pair++) {
    for (const grouped of pair===2?[true,false]:[false,true]) await comparison(pair,grouped)
  }
  report.detection = stats(report.comparison.flatMap(row=>row.detection))
  console.log(report.detection)
})
