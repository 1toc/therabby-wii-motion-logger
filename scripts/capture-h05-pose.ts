import { WebSocket } from 'ws';
import { writeFileSync } from 'node:fs';
import type { Frame,HubState,DeviceInfo } from '../shared/types.js';
const pose=process.argv[2];
if(!['face_up','face_down','nose_up'].includes(pose))throw Error('Expected face_up, face_down or nose_up');
const port=8768,target='00191d5a71a5',note='H05_別リモコン_加速度3姿勢';
const state=await(await fetch(`http://127.0.0.1:${port}/api/state`)).json() as HubState;
if(state.mode!=='LIVE'||!state.connected||state.device?.id!==target)throw Error('Expected the second Wii Remote in connected LIVE mode');
const socket=new WebSocket(`ws://127.0.0.1:${port}/ws`);let serial=0,collecting=false;const frames:Frame[]=[];
const pending=new Map<string,(value:any)=>void>();
socket.on('message',bytes=>{const message=JSON.parse(bytes.toString());if(message.type==='result')pending.get(message.id)?.(message);if(message.type==='frame'&&collecting)frames.push(message.frame);});
await new Promise<void>((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
const command=(action:string,args:Record<string,unknown>={})=>new Promise<any>((resolve,reject)=>{const id=String(++serial),timer=setTimeout(()=>{pending.delete(id);reject(Error('Command timeout'));},20000);pending.set(id,message=>{clearTimeout(timer);pending.delete(id);message.ok?resolve(message.result):reject(Error(message.error));});socket.send(JSON.stringify({id,action,args}));});
try {
 let current=state;
 if(pose==='face_up'&&!['recording','paused'].includes(current.recording.state))current=await command('record.start',{note,conditions:'別リモコン単体。利用者の姿勢保持の申告後、各6秒をAPI markerで区切る。校正・姿勢リセットなし。'});
 if(current.recording.state!=='recording'||current.recording.note!==note)throw Error('H05 recording is not active');
 const id=current.recording.id;
 await command('marker',{text:`H05_${pose}_start`});const start=Date.now();collecting=true;
 await new Promise(resolve=>setTimeout(resolve,6000));collecting=false;
 await command('marker',{text:`H05_${pose}_end`});
 if(pose==='nose_up')current=await command('record.stop');
 const good=frames.filter(f=>f.dataSource==='LIVE'&&f.connection.connected&&!f.quality.stale&&f.acceleration.valid);
 const mean=(values:number[])=>values.reduce((a,b)=>a+b,0)/values.length;
 const stats=(values:number[])=>values.length?{mean:mean(values),sd:Math.sqrt(mean(values.map(v=>(v-mean(values))**2))),min:Math.min(...values),max:Math.max(...values)}:null;
 const result={pose,deviceId:target,dataSource:'LIVE',sessionId:id,durationMs:Date.now()-start,receivedFrames:frames.length,validAccelerationFrames:good.length,axes:Object.fromEntries((['x','y','z'] as const).map(axis=>[axis,stats(good.map(f=>f.acceleration[axis]!))])),normG:stats(good.map(f=>Math.hypot(f.acceleration.x!,f.acceleration.y!,f.acceleration.z!))),recordingState:current.recording.state};
 writeFileSync(`docs/validation/h05-${pose}.json`,JSON.stringify(result,null,2));console.log(JSON.stringify(result));
 if(good.length<300)throw Error('Insufficient valid frames for six-second capture');
} finally {socket.terminate();}
