import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { readFile, mkdtemp, unlink, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { run, fixture, working, report, jobs, origin, stats } from './common.mjs'

const binary = process.env.K6_BIN || (process.platform === 'win32'
  ? join(process.env.LOCALAPPDATA,'ResolveAI','benchmark','k6-v2.4.0-windows-amd64','k6.exe') : 'k6')
const env = Object.fromEntries(['SystemRoot','PATH','HOME','USERPROFILE','TEMP','TMP','LOCALAPPDATA','APPDATA']
  .map(k => [k,process.env[k]]).filter(([,v])=>v))
const script = await readFile(new URL('./workload.k6.js',import.meta.url),'utf8')

async function measure(name, users, seconds) {
  const directory = await mkdtemp(join(tmpdir(),'resolveai-k6-'))
  const path = join(directory,'samples.json')
  const params = { clients: users.map(({ membershipId,cookie })=>({ membershipId,cookie })),
    target:origin, phase:name, writes:name !== 'warmup' }
  const source = 'const {clients,target,phase,writes} = ' + JSON.stringify(params) + '\n' + script
  try {
    const child = spawn(binary,['run','-q','--no-usage-report','--vus',String(users.length),'-d',seconds+'s',
      '--min-iteration-duration','700ms','--out','json=samples.json','-'], { cwd:directory, env, windowsHide:true })
    let out='', error=''
    child.stdout.on('data',d => { out+=d })
    child.stderr.on('data',d => { error+=d })
    child.stdin.on('error',()=>{})
    child.stdin.end(source)
    const code = await new Promise((resolve,reject)=>{
      child.once('error',reject)
      child.once('close',resolve)
    })
    if (code) {
      console.error('k6 exit',code,error.match(/(?:unknown flag|unknown option|SyntaxError|ReferenceError|TypeError|GoError|invalid value)[^\n]{0,90}/)?.[0]?.replace(/[\w.-]{20,}/g,'[redacted]'))
      throw new Error('k6 failed')
    }
    const elapsed = JSON.parse(out).elapsed
    assert.ok(elapsed>=seconds*990)
    const samples = (await readFile(path,'utf8')).trim().split('\n').map(line=>JSON.parse(line))
      .filter(point=>point.type==='Point' && point.metric==='http_req_duration')
      .map(({data})=>[data.tags.method, Number(data.tags.status), data.value])
    const failures = samples.filter(([method,status])=>status!==(method==='GET'?200:201)).length
    const summary = { name, vus:users.length, seconds, elapsed, failures, rps: samples.length*1000/elapsed,
      all:stats(samples.map(s=>s[2])), reads:stats(samples.filter(s=>s[0]==='GET').map(s=>s[2])),
      writes:stats(samples.filter(s=>s[0]==='POST').map(s=>s[2])) }
    console.log(summary)
    report.stages.push({ ...summary, samples })
    assert.ok(samples.length && failures===0 && summary.all.p95 < 1000)
  } finally {
    await unlink(path).catch(()=>{})
    await rmdir(directory).catch(()=>{})
  }
}

await run('load',async ()=>{
  report.k6 = execFileSync(binary,['version'],{ env, encoding:'utf8' }).trim()
  report.stages = []
  const { customers, where } = await fixture([20])
  await working(where,async ()=>{
    await measure('warmup',customers.slice(0,5),10)
    await measure('small',customers.slice(0,5),30)
    await measure('large',customers,60)
  })
  report.jobs = await jobs(where)
  const writes = report.stages.reduce((sum,stage)=>sum+stage.writes.n,0)
  assert.ok(writes>0 && report.jobs.done===writes && report.jobs.rules===writes && report.jobs.total===writes)
})
