import { readFileSync,readdirSync,writeFileSync,mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseCSV } from '../hub/recording/csv.js';
const stage=process.argv[2]??'H02';
if(!/^H\d{2}$/.test(stage))throw new Error('Specify a stage such as H02 or H03');
const mean=(v:number[])=>v.reduce((a,b)=>a+b,0)/v.length;
const summary=(v:number[])=>v.length?{n:v.length,mean:mean(v),sd:Math.sqrt(mean(v.map(x=>(x-mean(v))**2))),min:Math.min(...v),max:Math.max(...v)}:null;
const matches=readdirSync('recordings').filter(f=>f.endsWith('.json')).map(file=>({file,metadata:JSON.parse(readFileSync(join('recordings',file),'utf8').replace(/^\uFEFF/,''))})).filter(s=>s.metadata.note?.startsWith(stage)&&s.metadata.dataSource==='LIVE');
const sessions=matches.map(s=>{
 const csvFile=s.file.replace(/\.json$/,'.csv'),[headers,...values]=parseCSV(readFileSync(join('recordings',csvFile),'utf8'));
 const rows=values.map(v=>Object.fromEntries(headers.map((h,i)=>[h,v[i]]))),times=rows.map(r=>Number(r.elapsed_ms));
 const cols=['accel_x_g','accel_y_g','accel_z_g','gyro_x_dps','gyro_y_dps','gyro_z_dps'];
 const stats=(rr:typeof rows)=>({rows:rr.length,axes:Object.fromEntries(cols.map(c=>[c,summary(rr.filter(r=>r[c]!=='').map(r=>Number(r[c])))])),accelerationNormG:summary(rr.filter(r=>cols.slice(0,3).every(c=>r[c]!=='')).map(r=>Math.hypot(...cols.slice(0,3).map(c=>Number(r[c])))))});
 return {csvFile,metadataFile:s.file,note:s.metadata.note,startedAt:s.metadata.startedAt,durationMs:s.metadata.recording.durationMs,observedHz:(rows.length-1)*1000/(times.at(-1)!-times[0]),hostIntervalMs:summary(times.slice(1).map((t,i)=>t-times[i])),sequenceDiscontinuities:rows.slice(1).filter((r,i)=>Number(r.sequence)-Number(rows[i].sequence)!==1).length,flags:Object.fromEntries(['data_source','connection_status','accel_valid','gyro_valid','orientation_valid','ir_valid','stale','calibration_status'].map(c=>[c,rows.reduce((o,r)=>{o[r[c]]=(o[r[c]]??0)+1;return o;},{} as Record<string,number>)])),overall:stats(rows),nominalTenSecondWindows:Array.from({length:6},(_,i)=>({seconds:[i*10,(i+1)*10],...stats(rows.filter(r=>Number(r.elapsed_ms)>=i*10000&&Number(r.elapsed_ms)<(i+1)*10000))}))};
});
mkdirSync('docs/validation',{recursive:true});writeFileSync(`docs/validation/${stage.toLowerCase()}-analysis.json`,JSON.stringify({analysis:`${stage} actual hardware check; source files unchanged; nominal windows are not exact operation annotations`,sessions},null,2));
console.log(JSON.stringify(sessions.map(s=>({csvFile:s.csvFile,rows:s.overall.rows,durationMs:s.durationMs,hz:s.observedHz,sequenceDiscontinuities:s.sequenceDiscontinuities,accelerationNorm:s.overall.accelerationNormG})),null,2));
