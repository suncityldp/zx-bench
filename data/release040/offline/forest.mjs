// Single trial. Expected answers never enter this container.
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {cpus} from 'node:os'
const input=[]
for await(const buf of process.stdin) input.push(buf)
const {query,edges,schema}=JSON.parse(Buffer.concat(input))
if(edges.length!==100000)throw Error('scale')
const db=new DatabaseSync(':memory:')
db.exec(schema)
db.exec('BEGIN')
const add=db.prepare('INSERT INTO employees(id,name,manager_id) VALUES(?,?,?)')
for(const [id,boss] of edges) add.run(id,'E'+id,boss)
db.exec('COMMIT; PRAGMA query_only=ON')
const size=db.prepare('SELECT count(*) n FROM employees').get().n
if(size!==100000)throw Error('database size')
const sqlite=db.prepare('SELECT sqlite_version() v').get().v
// Do not pre-run or prepare the tested query. Include preparation, sorting and all fetches.
const rows=[]
const start=process.hrtime.bigint()
const stmt=db.prepare(query)
if(query.slice(stmt.sourceSQL.length).trim() || !/^\s*(WITH|SELECT)\b/i.test(query))throw Error('single query')
for(const row of stmt.iterate()){
 if(rows.length>=size)throw Error('excess rows')
 rows.push(row)
}
const queryNs=Number(process.hrtime.bigint()-start)
const columns=stmt.columns().map(c=>c.name)
const plan=db.prepare('EXPLAIN QUERY PLAN '+query).all().map(x=>x.detail)
const env={node:process.version,sqlite,cpu:cpus()[0].model}
for(const key of ['cpu.max','memory.max','memory.peak']){
 try{env[key]=readFileSync('/sys/fs/cgroup/'+key,'utf8').trim()}catch(err){if(err.code!=='ENOENT')throw err}
}
const hash=createHash('sha256')
for(const row of rows){
 const line=JSON.stringify([row.id,row.manager_id,row.depth])
 if(line.length>150)throw Error('invalid result width')
 hash.update(line+'\n')
}
db.close()
process.stdout.write(JSON.stringify({queryNs,env,size,columns,plan,output:hash.digest('hex'),rows:rows.length}))
