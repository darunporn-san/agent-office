import {dependencyRegistry as reg,validateGraph} from './src/data/dependency-registry.ts'
import {TASKS} from './src/data/workflow.ts'
import {QA_TASKS} from './src/data/qa.ts'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
assert.equal(reg.issues.length,0)
assert.equal(new Set(TASKS.map(x=>x.id)).size,TASKS.length)
assert.equal(QA_TASKS.length,20)
let tables=[]
for(const [name,graph] of [['Task',new Map(TASKS.map(t=>[t.id,t.dependencies]))],['Unit',reg.units]]){
 const nodes=[...graph.keys()],edges=[],degrees=new Map()
 for(const [to,parents] of graph){
   const unique=new Set(parents)
   assert.equal(unique.size,[...parents].length)
   degrees.set(to,unique.size)
   for(const from of unique){assert(graph.has(from)&&from!==to);edges.push([from,to])}
 }
 const roots=nodes.filter(i=>!degrees.get(i)),leaves=nodes.filter(i=>!edges.some(e=>e[0]===i))
 const order=[...roots]
 for(const id of order)for(const [from,to] of edges)if(from===id){
   degrees.set(to,degrees.get(to)-1)
   if(!degrees.get(to))order.push(to)
 }
 assert.equal(order.length,nodes.length)
 assert.equal(validateGraph(new Map([...graph].map(([i,p])=>[i,[...p]]))).length,0)
 console.log(name,nodes.length,edges.length,roots,leaves,'isolated',roots.filter(i=>leaves.includes(i)),order.join(' '))
 tables.push('### '+name+' DAG\n\n```mermaid\nflowchart LR\n'+nodes.map((n,i)=>'  n'+i+'["'+n+'"]').join('\n')+'\n'+edges.map(([a,b])=>'  n'+nodes.indexOf(a)+' --> n'+nodes.indexOf(b)).join('\n')+'\n```')
}
writeFileSync('graphs.md',tables.join('\n\n'))
console.log('QA',QA_TASKS.map(t=>t.id+':'+t.taskCategory).join(' '))

