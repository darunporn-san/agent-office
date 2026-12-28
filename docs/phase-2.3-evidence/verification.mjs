import {registerHooks,syncBuiltinESMExports} from 'node:module'
import {existsSync,readFileSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import ts from 'typescript'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import cp from 'node:child_process'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
const cwd=process.cwd()
assert.ok(path.basename(cwd).startsWith('.audit23-'))
const runs='probe-runs-'+Date.now()
process.env.AGENT_RUNS_DIR=path.resolve(runs)
process.env.AGENT_DB_PATH=path.resolve(runs+'.db')
process.env.AGENT_CODEX_PATH=path.resolve('disabled-codex.mjs')
process.env.AGENT_OFFICE_ROOT=cwd
let launches=[]
const original=cp.spawn
cp.spawn=function(exe,args,...rest){
 if(exe===process.execPath && args[0]?.endsWith('agent-state.mjs'))return original.call(this,exe,args,...rest)
 assert.ok(args[2]?.endsWith('cli.ts'))
 const child=new EventEmitter()
 child.stderr=new PassThrough()
 child.pid=process.pid
 launches.push(args)
 queueMicrotask(()=>child.emit('spawn'))
 child.unref=()=>{}
 return child
}
syncBuiltinESMExports()
registerHooks({
 load(url,ctx,next){if(!url.endsWith('/src/lib/workspace.ts'))return next(url,ctx)
 return {format:'module',source:ts.transpileModule(readFileSync(new URL(url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText,shortCircuit:true}},
 resolve(spec,ctx,next){
 if(spec==='next/server')return next('next/server.js',ctx)
 if(spec.startsWith('@/'))spec=path.resolve('src',spec.slice(2))
 if((spec.startsWith('.')||path.isAbsolute(spec))&&!path.extname(spec)){
 const base=path.resolve(path.dirname(fileURLToPath(ctx.parentURL)),spec)
 if(existsSync(base+'.ts'))return next(new URL('file:///'+(base+'.ts').replaceAll('\\','/')).href,ctx)
 }
 return next(spec,ctx)
 }})
const {createProject,setTeamConfig}=await import('./src/lib/projects-repo.ts')
const {getWorkflow,saveWorkflow}=await import('./src/lib/project-workflow.ts')
const {getDb}=await import('./src/lib/db.ts')
const {GET}=await import('./src/app/api/projects/[id]/readiness/route.ts')
const {POST}=await import('./src/app/api/projects/[id]/runs/route.ts')
const {findBaBaseline}=await import('./src/lib/requirement-versions.ts')
const {runWorkflow}=await import('./orchestrator/workflow-engine.ts')
const {resolveQaData,qaInputs,validBuildInput}=await import('./orchestrator/qa-tasks.ts')
const {evaluateReadiness}=await import('./src/data/readiness.ts')
const {defaultWorkflow}=await import('./src/data/workflow.ts')
const {QA_TASKS}=await import('./src/data/qa.ts')
const {ROLE_KEYS}=await import('./orchestrator/types.ts')
const {readinessSnapshot}=await import('./src/lib/readiness-snapshot.ts')
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const save=(name,data)=>{mkdirSync(path.dirname(name),{recursive:true});writeFileSync(name,JSON.stringify(data))}
const content='FR-01 login'
const valid=JSON.stringify({userStories:[{id:'US-01',description:'login'}],acceptanceCriteria:[{id:'AC-01',description:'valid'}]})
const team=(...active)=>Object.fromEntries(ROLE_KEYS.map(x=>[x,active.includes(x)]))
const logger={info(){},warn(){},error(){}}
const calls=[]
const agent=async r=>{
 calls.push(r.taskId)
 const files=r.role==='ba'?{'requirements.json':valid}:r.role==='sa'?{'architecture.json':'{"modules":[{"id":"m1"}]}','implementation-plan.json':'{"tasks":[{"owner":"backend","api":false}]}','openapi.yaml':'openapi: 3.0.0\npaths:\n  /login: {}'}:{'design-spec.json':'{"screens":["login"]}'}
 return {status:'completed',request:r,startedAt:new Date().toISOString(),finishedAt:new Date().toISOString(),cli:null,validationErrors:[],handoff:{projectId:'fixture',requirementId:'requirement',requirementVersion:'1.0.0',runId:r.runId,agent:r.role,taskId:r.taskId,status:'completed',summary:'fixture',artifacts:Object.entries(files).map(([name,content])=>({name,content,path:'.agent-office/artifacts/'+name,mediaType:'application/json'})),changedFiles:[],acceptanceCriteria:[],blockers:[],openQuestions:[],nextActions:[]}}
}
const create=async name=>{
 const dir=path.resolve('projects',name)
 mkdirSync(dir,{recursive:true})
 const file=path.join(dir,'requirement.md')
 writeFileSync(file,content)
 const project=createProject({path:dir,name,description:'',isGit:false,branch:null,requirementFile:'requirement.md'})
 const id=project.id,request=method=>new Request('http://localhost/api/projects/'+id,{method,headers:{host:'localhost','content-type':'application/json'},body:method==='POST'?'{}':undefined})
 const params={params:Promise.resolve({id})}
 const get=async()=>{const res=await GET(request('GET'),params);assert.equal(res.status,200);return res.json()}
 const start=async()=>POST(request('POST'),params)
 setTeamConfig(id,team('ba','sa'))
 const ready=await get()
 const workflow=getWorkflow(id)
 const runId='before-'+name, office=path.resolve(runs,runId,'.agent-office')
 const snapshot={projectId:id,content,version:ready.requirementVersion,workflow}
 const meta={requirementPath:file,requirementVersion:'1.0.0',requirementHash:digest(content)}
 const stage={role:'BA',name:'01-ba',status:'completed',summary:'ok',at:new Date().toISOString()}
 const state={finished:true,awaitingApproval:false,requirementPath:file,stages:[stage,{...stage,role:'Human',name:'01-approval'}]}
 const handoff={projectId:id,runId,taskId:'ba-ba',agent:'ba',status:'completed',requirementVersion:'1.0.0',artifacts:[{path:'requirements.json',content:valid}]}
 save(path.join(office,'state.json'),state)
 save(path.join(office,'requirement-input.json'),snapshot)
 save(path.join(office,'requirement-meta.json'),meta)
 save(path.join(office,'handoffs/ba-ba.json'),handoff)
 save(path.join(office,'context/ba-ba.json'),{model:'gpt-6.2-sol',inputs:{currentRequirement:content}})
 save(path.join(office,'artifacts/requirements.json'),JSON.parse(valid))
 return {project,id,file,office,meta,handoff,state,stage,snapshot,workflow,get,start}
}

// Run only in a disposable Git archive with the original dependencies available.
console.log('=== probe ===')
{
for(const [name,decision] of [['ok',{decision:'approve'}],['reject',{decision:'reject'}],['pending',{decision:'pending'}],['invalid',{decision:'invalid'}],['empty',{}],['missing',null],['wronghash',{decision:'approve'}],['stale',{decision:'approve'}],['corrupt',{decision:'approve'}],['legacy',{decision:'approve'}]]){
 const f=await create(name)
 setTeamConfig(f.id,team('sa'))
 if(decision)save(path.join(f.office,'approval.json'),decision)
 if(name==='wronghash')save(path.join(f.office,'requirement-meta.json'),{...f.meta,requirementHash:'bad'})
 if(name==='stale')writeFileSync(f.file,'FR-02 new')
 if(name==='corrupt')writeFileSync(path.join(f.office,'artifacts/requirements.json'),'{}')
 if(name==='legacy')rmSync(path.join(f.office,'requirement-input.json'))
 const ready=await f.get(),baseline=await findBaBaseline(f.project),response=await f.start()
 const web=await response.json()
 let worker='n/a'
 if(response.status===202){
 const snapshot=path.resolve(runs,web.runId,'.agent-office/requirement-input.json')
 const result=await runWorkflow({runId:web.runId,requirementPath:f.file,requirementSnapshotPath:snapshot,roles:['sa'],stopAfter:'sa'},logger,undefined,agent)
 worker=result.stages.sa?.status
 }
 console.log('F1',name,'baseline',baseline?.approved,'ready',ready.canStartRun,'system',ready.taskReadiness.system.canRun,'code',ready.blockingReasons.map(x=>x.code).join(','),'web',response.status,'worker',worker)
}
const f=await create('evidence')
save(path.join(f.office,'approval.json'),{decision:'approve'})
for(const [name,data] of [['both',valid],['no-ac','{"userStories":[{"id":"US-01"}]}'],['invalid','{}'],['fake-ac','{"userStories":[{"id":"US-01","description":"AC-01 is missing"}]}']]){
 const h={...f.handoff,artifacts:[{path:'requirements.json',content:data}]}
 save(path.join(f.office,'handoffs/ba-ba.json'),h)
 writeFileSync(path.join(f.office,'artifacts/requirements.json'),data)
 const r=await f.get()
 console.log('F2',name,r.agentReadiness.ba.completedTaskCount,r.taskReadiness.criteria.completionEvidence,r.taskReadiness.system.canRun,(await findBaBaseline(f.project))?.approved)
}
save(path.join(f.office,'handoffs/ba-ba.json'),f.handoff)
rmSync(path.join(f.office,'artifacts/requirements.json'))
let r=await f.get()
console.log('F2 missing file',r.agentReadiness.ba.completedTaskCount,r.taskReadiness.system.canRun)
const qa={mode:'qa-only',projectType:'existing',targetBuild:'b2',environment:'test',targetUrl:'https://example.test',requirementVersion:1,approved:{'acceptance-criteria':'AC-01','openapi.yaml':'openapi: 3.0.0\npaths:\n  /login: {}','api-ready':'{"apiReady":true,"targetBuild":"b1"}'}}
const identity={projectId:'fixture',runId:'test-run',requirementVersion:'1.0.0',requirementHash:digest(content)}
const task=QA_TASKS.find(t=>t.id==='api-test')
const prior={'api-test-cases.json':JSON.stringify({cases:['login']})}
const inspect=(config,prior,handoffs={})=>{
 const res=resolveQaData(config,handoffs,prior,true,identity)
 const inputs=qaInputs(task,config,handoffs,prior,true,{},identity)
 console.log('F3',res.buildEvidence,'api-ready',res.data['api-ready'],'missing',inputs.missing,'build',inputs.inputs['target-build'])
}
inspect(qa,prior)
inspect({...qa,approved:{...qa.approved,'api-ready':'{}'}},prior)
inspect({...qa,approved:{...qa.approved,'api-ready':'{"apiReady":true}'}},prior)
const workflow=defaultWorkflow(qa)
workflow.disabled=QA_TASKS.filter(t=>!['api-test','api-test-cases'].includes(t.id)).map(t=>t.id)
const pure=evaluateReadiness({workflow,enabled:team('tester'),requirement:content,requirementVersion:1,execution:{'api-test-cases':'completed'},artifacts:{'api-test-cases.json':{producer:'api-test-cases',content:prior['api-test-cases.json'],requirementVersion:1}}})
console.log('F3 readiness',pure.results.get('api-test').blockingReasons.map(x=>x.code),pure.results.get('api-test-cases').completionEvidence)
const review={...identity,status:'completed',agent:'reviewer',taskId:'review-review',artifacts:[{path:'review-report.json',content:'{"testableBuild":true}'}]}
const build=resolveQaData(qa,{review},{},true,identity)
console.log('F3 legacy',build.buildEvidence,build.data['testable-build'],validBuildInput('testable-build',build.data['testable-build'],qa.targetBuild))
const p=await create('parallel')
const inputs={...p.snapshot,workflow:defaultWorkflow()}
save(path.resolve('parallel.json'),inputs)
let start=calls.length,active=0,peak=0
const res=await runWorkflow({runId:'parallel-test',requirementPath:p.file,requirementSnapshotPath:path.resolve('parallel.json'),roles:['ba','sa','ux-ui'],autoApprove:true,stopAfter:'sa'},logger,undefined,async req=>{
 active++;peak=Math.max(peak,active)
 await new Promise(ok=>setTimeout(ok,50))
 active--
 return agent(req)
})
console.log('F4 parallel',res.status,peak,calls.slice(start))
const bad=await create('invalidteam')
getDb().prepare('UPDATE projects SET team=? WHERE id=?').run(JSON.stringify({ba:true,sa:'off'}),bad.id)
const b=await bad.get()
console.log('F7 invalid team',b.canStartRun,b.blockingReasons.map(x=>x.code),(await bad.start()).status)
console.log('Mock launches',launches.length,'mock runner calls',calls.length)

}

console.log('=== more ===')
{

const f=await create('negative')
setTeamConfig(f.id,team('sa'))
save(path.join(f.office,'state.json'),{...f.state,stages:[f.stage]})
console.log('no approval', (await f.get()).canStartRun,(await f.start()).status)
save(path.join(f.office,'approval.json'),{decision:'approve'})
console.log('approval without stage', (await f.get()).canStartRun,(await f.start()).status)
save(path.join(f.office,'state.json'),f.state)
const bad=await create('bad-team')
setTeamConfig(bad.id,team('ba'))
getDb().prepare('UPDATE projects SET team=? WHERE id=?').run(JSON.stringify({ba:'false',sa:false,'ux-ui':false,frontend:false,backend:false,reviewer:false,devops:false,tester:false}),bad.id)
const snapshot=await bad.get()
const post=await bad.start()
console.log('invalid ba',snapshot.canStartRun,snapshot.blockingReasons.map(x=>x.code),post.status,launches.at(-1)?.at(-3))
const g=await create('wrong')
save(path.join(g.office,'approval.json'),{decision:'approve'})
for(const change of [{agent:'sa'},{projectId:'other'},{taskId:'bad'},{runId:'other'},{requirementVersion:'2.0.0'}]){
 save(path.join(g.office,'handoffs/ba-ba.json'),{...g.handoff,...change})
 const ready=await g.get()
 console.log('identity',Object.keys(change),ready.agentReadiness.ba.completedTaskCount,ready.taskReadiness.system.canRun)
}
const {getWorkflow:workflow}=await import('./src/lib/project-workflow.ts')
const {validWorkflow}=await import('./src/data/workflow.ts')
const config=workflow(g.id)
for(const changed of [{disabled:['analysis','analysis']},{dependencies:{...config.dependencies,unknown:[]}}, {dependencies:{...config.dependencies,analysis:['criteria']}}]){
 const value={...config,...changed}
 console.log('config',Object.keys(changed),validWorkflow(value),evaluateReadiness({workflow:value,enabled:team('ba'),requirement:content,requirementVersion:1}).issues.map(x=>x.detail??x.code))
}
const {approvalPolicy}=await import('./src/data/execution-policy.ts')
console.log('policy',approvalPolicy({baRequested:true,revision:1}),approvalPolicy({baRequested:false,revision:1,qa:{approved:{'api-ready':'yes'},requirementVersion:1}}))
const {createDependencyRegistry}=await import('./src/data/dependency-registry.ts')
const {TASKS}=await import('./src/data/workflow.ts')
for(const [id,set] of [['missing', [...TASKS.slice(1)]],['duplicate',[...TASKS,TASKS[0]]],['unknown',[...TASKS,{...TASKS[0],id:'new'}]],['wrongStage',[{...TASKS[0],stage:'invalid'},...TASKS.slice(1)]]]){
 console.log('registry',id,createDependencyRegistry(set).issues.map(x=>x.detail??x.code).slice(0,4))
}
const z=await create('extraedge')
const v=await create('extraenabled')
for(const [fixture,key,change] of [[z,'unknown',{dependencies:{...z.workflow.dependencies,unknown:[]}}],[v,'duplicate',{disabled:['analysis','analysis']}]]) {
 const cfg={...fixture.workflow,...change}
 const resp=saveWorkflow(fixture.id,cfg)
 const ready=await fixture.get()
 console.log('workflow',key,!!resp,ready.canStartRun,ready.blockingReasons.map(x=>x.code),ready.taskReadiness.analysis.blockingReasons.map(x=>x.code),(await fixture.start()).status)
}
const c=await create('meta')
const initial=await c.get()
save(path.join(c.office,'approval.json'),{decision:'approve'})
const pre=await c.get()
save(path.join(c.office,'approval.json'),{decision:'reject'})
const post2=await c.get()
console.log('approval snapshot id changed',pre.snapshotId!==post2.snapshotId)
const {readFile}=await import('node:fs/promises')
let count=0
try{await readinessSnapshot(c.project,async file=>{let text=await readFile(file,'utf8').catch(()=>undefined);if(file.endsWith('approval.json')&&count++===0)save(file,{decision:'approve'});return text})}catch(e){console.log('snapshot rejected',e.message)}
const missing=await create('missing-meta')
save(path.join(missing.office,'approval.json'),{decision:'approve'})
rmSync(path.join(missing.office,'requirement-meta.json'))
const m=await missing.get()
console.log('no meta',m.agentReadiness.ba.completedTaskCount,m.taskReadiness.system.canRun,(await findBaBaseline(missing.project)).approved)

}

console.log('=== extra ===')
{
const qa={mode:'qa-only',projectType:'existing',targetBuild:'b2',environment:'test',targetUrl:'https://example.test',requirementVersion:1,approved:{'acceptance-criteria':'AC-01','openapi.yaml':'openapi: 3.0.0\npaths:\n  /login: {}','api-ready':'{"apiReady":true,"targetBuild":"b1"}'}}
const identity={projectId:'fixture',runId:'test-run',requirementVersion:'1.0.0',requirementHash:digest(content)}
const task=QA_TASKS.find(t=>t.id==='api-test')
const prior={'api-test-cases.json':JSON.stringify({cases:['login']})}

const q=await create('qa')
const config=defaultWorkflow({...qa,approved:{...qa.approved,'api-ready':'{"apiReady":true,"targetBuild":"b2"}'}})
config.disabled=QA_TASKS.filter(t=>t.id!=='api-test').map(t=>t.id)
setTeamConfig(q.id,team('tester'))
saveWorkflow(q.id,config)
const h={...identity,projectId:q.id,runId:q.handoff.runId,agent:'tester',taskId:'api-test-cases',status:'completed'}
const payload={projectId:h.projectId,runId:h.runId,requirementVersion:h.requirementVersion,taskId:h.taskId,status:'completed',attempt:0,artifactVersion:1,category:'planning',targetBuild:'b1',environment:'test',testScope:'API',sourceArtifactVersions:{},data:{cases:['old-build']},evidenceReferences:[]}
const {validQaArtifact}=await import('./orchestrator/qa-tasks.ts')
console.log('QA valid source',validQaArtifact('api-test-cases',JSON.stringify(payload),'1.0.0','b1'),validQaArtifact('api-test-cases',JSON.stringify(payload),'1.0.0','b2'))
assert.equal(validQaArtifact('api-test-cases',JSON.stringify(payload),'1.0.0','b1'),true)
const rel='qa/'+h.runId+'/'+h.taskId+'/0/api-test-cases.json'
save(path.join(q.office,'artifacts',rel),payload)
save(path.join(q.office,'handoffs/api-test-cases.json'),{...h,artifacts:[{path:'.agent-office/artifacts/'+rel,content:JSON.stringify(payload)}]})
save(path.join(q.office,'state.json'),{...q.state,stages:[...q.state.stages,{...q.stage,role:'Tester',name:h.taskId}]})
save(path.join(q.office,'approval.json'),{decision:'approve'})
const b=await findBaBaseline(q.project)
const ready=await q.get()
console.log('QA previous',b.artifacts['api-test-cases.json'],'current',config.qa.targetBuild,'readiness',ready.canStartRun,ready.taskReadiness['api-test'].blockingReasons.map(x=>x.code))
const post=await q.start()
const result=await post.json()
console.log('QA web',post.status)
if(post.status===202){
 const snapshot=path.resolve(runs,result.runId,'.agent-office/requirement-input.json')
 const out=await runWorkflow({runId:result.runId,requirementPath:q.file,requirementSnapshotPath:snapshot,roles:['tester']},logger,undefined,async req=>{
 console.log('QA runner',req.taskId,req.prompt.includes('old-build'),req.prompt.includes('b2'))
 return {status:'failed',request:req,startedAt:new Date().toISOString(),finishedAt:new Date().toISOString(),cli:null,validationErrors:[],retryable:false,error:'fixture stop'}
 })
 console.log('QA result',out.stages['api-test']?.status)
}
const f=await create('partial')
const partial=JSON.stringify({userStories:[{id:'US-01'}]})
const partialHandoff={...f.handoff,artifacts:[{path:'requirements.json',content:partial}]}
save(path.join(f.office,'handoffs/ba-ba.json'),partialHandoff)
writeFileSync(path.join(f.office,'artifacts/requirements.json'),partial)
save(path.join(f.office,'approval.json'),{decision:'approve'})
const r=await f.get()
console.log('F4 partial',r.taskReadiness.criteria.completionEvidence,r.taskReadiness.system.canRun,r.executionUnits.find(x=>x.stage==='sa').canRun)
const snap=path.resolve('partial.json')
save(snap,f.snapshot)
const out=await runWorkflow({runId:'partial-run',requirementPath:f.file,requirementSnapshotPath:snap,roles:['ba','sa'],autoApprove:true,stopAfter:'sa'},logger,undefined,async req=>{
 const res=await agent(req)
 if(req.role==='ba'){res.handoff.artifacts[0].content=partial;const {parseBaHandoff}=await import('./orchestrator/ba-handoff.ts');const validated=parseBaHandoff(JSON.stringify(res.handoff),JSON.parse(readFileSync('schemas/agent-handoff.schema.json')),req);console.log('BA schema',validated.errors);assert.ok(validated.handoff)}
 return res
})
console.log('F4 worker',out.status,calls)
const p=await create('race')
let count=0
const x=await Promise.all([p.start(),p.start()])
console.log('race',x.map(v=>v.status),new Set((await Promise.all(x.map(v=>v.json()))).map(v=>v.runId)).size,launches.length)
const {qaPath}=await import('./orchestrator/qa-tasks.ts')
const limit=defaultWorkflow({mode:'qa-only',projectType:'existing',requirementVersion:1,targetBuild:'b2',environment:'test',targetUrl:'https://example.test',approved:{'acceptance-criteria':'AC-01','approved-requirements':valid,'openapi.yaml':'openapi: 3.0.0\npaths:\n  /login: {}','integration-contract':'contract','design-spec.json':'{"screens":["login"]}','user-flow':'login','interface-specs':'login','api-ready':'{"targetBuild":"b2","apiReady":true}','ui-ready':'{"targetBuild":"b2","uiReady":true}','regression-scope':'login','approved-nfr':'login','tracking-spec':'events','test-framework':'runner'}})
const enabled=['automation-test-prep','functional-test-cases','api-test-cases','integration-test-cases','ui-test-cases','e2e-test-cases','api-test','ui-test','regression','test-report']
limit.disabled=QA_TASKS.filter(t=>!enabled.includes(t.id)).map(t=>t.id)
save('limit.json',{...q.snapshot,workflow:limit})
let planning=0,executing=0,maxPlanning=0,maxExecuting=0,trace=[]
const stress=await runWorkflow({runId:'qa-limit',requirementPath:q.file,requirementSnapshotPath:path.resolve('limit.json'),roles:['tester']},logger,undefined,async req=>{
 const task=QA_TASKS.find(t=>t.id===req.taskId)
 const isPlan=task.taskCategory==='planning'
 trace.push(req.taskId)
 if(isPlan)maxPlanning=Math.max(maxPlanning,++planning)
 else maxExecuting=Math.max(maxExecuting,++executing)
 await new Promise(ok=>setTimeout(ok,180))
 if(isPlan)planning--
 else executing--
 const out=await agent(req)
 out.handoff.projectId=q.id
 out.handoff.artifacts=[{name:task.outputArtifacts[0],path:qaPath(req.runId,task,req.attempt),content:JSON.stringify(isPlan?{cases:['AC-01']}:{verdict:'PASS',acceptanceCriteriaIds:['AC-01']})}]
 out.cli={raw:{commands:[{id:'test',exitCode:0}]},usage:null,totalCostUsd:null}
 return out
})
console.log('QA block',Object.entries(stress.stages).filter(([i,s])=>s.status==='blocked').map(([i,s])=>[i,s.summary])); console.log('QA limit',maxPlanning,maxExecuting,trace,stress.status,stress.stages['test-report']?.status)
const {resolveQaData:resolve}=await import('./orchestrator/qa-tasks.ts')
const {stageBarrier}=await import('./src/data/execution-policy.ts')
const {runWorkflow:worker}=await import('./orchestrator/workflow-engine.ts')
const {readinessSnapshot:check}=await import('./src/lib/readiness-snapshot.ts')
const opts={...q.snapshot,workflow:limit}
const plan=defaultWorkflow({...limit.qa,approved:{...limit.qa.approved,'test-framework':'runner'}})
plan.disabled=QA_TASKS.filter(t=>!['api-test-cases','functional-test-cases','integration-test-cases','ui-test-cases','e2e-test-cases'].includes(t.id)).map(t=>t.id)
save('plan.json',{...opts,workflow:plan})
const logs=[]
let concurrent=0,max=0
const planResult=await worker({runId:'qa-plan',requirementPath:q.file,requirementSnapshotPath:path.resolve('plan.json'),roles:['tester']},logger,undefined,async req=>{
 logs.push(req.taskId);max=Math.max(max,++concurrent)
 await new Promise(ok=>setTimeout(ok,250))
 concurrent--
 const out=await agent(req)
 out.handoff.projectId=q.id
 const task=QA_TASKS.find(t=>t.id===req.taskId)
 out.handoff.artifacts=[{name:task.outputArtifacts[0],path:qaPath(req.runId,task,req.attempt),content:JSON.stringify({cases:['AC-01']})}]
 return out
})
console.log('plan limit',max,logs,planResult.status)

}

console.log('=== parallel ===')
{

const {qaPath,validQaArtifact}=await import('./orchestrator/qa-tasks.ts')
const {parseBaHandoff}=await import('./orchestrator/ba-handoff.ts')
const {validateHandoff}=await import('./orchestrator/handoff-validator.ts')
const {TASKS}=await import('./src/data/workflow.ts')
const {dependencyRegistry}=await import('./src/data/dependency-registry.ts')
const f=await create('full-stack')
const config=defaultWorkflow({mode:'full-stack',projectType:'existing',targetBuild:'b1',environment:'test',targetUrl:'https://example.test',requirementVersion:1,approved:{'integration-contract':'contract','test-framework':'runner','accessibility-scope':'scope','visual-baseline':'image','approved-nfr':'NFR-01','tracking-spec':'events','bug-fix':'fix','bug-id':'bug1','original-case':'AC-01','regression-scope':'login'}})
config.disabled=[]
save('full.json',{...f.snapshot,workflow:config})
const base={projectId:f.id,requirementVersion:'1.0.0',targetBuild:'b1',environment:'test'}
const records=[],active=new Set()
const schema=JSON.parse(readFileSync('schemas/agent-handoff.schema.json'))
const mock=async req=>{
 const out=await agent(req)
 const h=out.handoff
 h.projectId=f.id
 const id=req.taskId
 const qa=QA_TASKS.find(t=>t.id===id)
 if(qa)h.artifacts=[{name:qa.outputArtifacts[0],path:qaPath(req.runId,qa,req.attempt),mediaType:'application/json',content:JSON.stringify(qa.taskCategory==='planning'?{cases:['AC-01']}:{verdict:'PASS',acceptanceCriteriaIds:['AC-01']})}]
 if(req.role==='sa')h.artifacts[1].content=JSON.stringify({tasks:[{owner:'backend',api:true},{owner:'frontend',api:true}]})
 if(req.role==='ux-ui')h.artifacts[0].content=JSON.stringify({screens:['login'],userFlow:['login']})
 const dev=['backend','frontend'].includes(req.role)
 if(dev||req.role==='reviewer'){
 const name=dev?req.role+'-result.json':'review-report.json'
 h.artifacts=[{name,path:'.agent-office/artifacts/'+name,mediaType:'application/json',content:JSON.stringify({...base,apiReady:true,uiReady:true,integratedComponents:true,testableBuild:true,integratedBuild:true})}]
 }
 if(req.role==='devops')h.artifacts=[{name:'environment.json',path:'.agent-office/artifacts/environment.json',mediaType:'application/json',content:'{"ok":true}'}]
 assert.deepEqual(validateHandoff(h,schema,req),[])
 if(req.role==='ba')assert.ok(parseBaHandoff(JSON.stringify(h),schema,req).handoff)
 out.cli={raw:{commands:[{id:'cmd',exitCode:0}]},usage:null,totalCostUsd:null}
 records.push([id,[...active]])
 active.add(id)
 await new Promise(ok=>setTimeout(ok,dev?500:120))
 active.delete(id)
 return out
}
const result=await runWorkflow({runId:'full-fixture',requirementPath:f.file,requirementSnapshotPath:path.resolve('full.json'),roles:ROLE_KEYS,autoApprove:true},logger,undefined,mock)
console.log('full',result.status,records.length,records.filter(([k,v])=>v.length>0).map(([k,v])=>[k,v.join(',')]),Object.entries(result.stages).filter(([k,v])=>v.status!=='completed').map(([k,v])=>[k,v.status,v.summary]))
const matches=QA_TASKS.filter(t=>validQaArtifact(t.id,result.handoffs[t.id]?.artifacts[0]?.content??'','1.0.0','b1'))
console.log('verified QA',matches.length,'missing',QA_TASKS.filter(t=>!matches.includes(t)).map(t=>t.id))
const data=resolveQaData(config.qa,result.handoffs,{},true,{projectId:f.id,runId:'full-fixture',requirementVersion:'1.0.0',requirementHash:digest(content)})
console.log('QA results',Object.keys(data.results).length,data.buildEvidence,'report',result.stages['test-report']?.status)
setTeamConfig(f.id,team(...ROLE_KEYS))
saveWorkflow(f.id,config)
save(path.resolve(runs,'full-fixture/.agent-office/requirement-input.json'),{...f.snapshot,workflow:config})
const now=await f.get()
console.log('snapshot',now.buildEvidence, now.agentReadiness.tester.completedTaskCount,now.agentReadiness.ba.completedTaskCount,now.agentReadiness.sa.completedTaskCount,now.agentReadiness['ux-ui'].completedTaskCount)
console.log('unverified',Object.entries(now.taskReadiness).filter(([k,v])=>v.completionEvidence==='UNVERIFIED').map(([k])=>k))
console.log('blocked',Object.entries(now.taskReadiness).filter(([k,v])=>v.readinessStatus==='BLOCKED').map(([k,v])=>k))

}

getDb().close()

