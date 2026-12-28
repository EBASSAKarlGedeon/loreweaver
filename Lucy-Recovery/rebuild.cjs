/* Run with Node 22+ . Input paths can be individual Lucy exports or folders. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const base = JSON.parse(fs.readFileSync(path.join(__dirname,'Lucy Court.json'),'utf8'));
const roster = Object.values(base.entries).filter(e=>e.key.some(k=>k.startsWith('ARRIVAL='))).map(e=>{
    const id=e.key.find(k=>k.startsWith('ARRIVAL=')).slice(8);
    const name=e.key[0];
    return {id,name,e,aliases:[name,id.replaceAll('_',' '),...(id==='MERCHANT'?['Exotic Merchant']:[])]};
});
assert.equal(new Set(roster.map(r=>r.id)).size,12);
function readCard(file) {
    const bytes=fs.readFileSync(file);
    if (/\.json$/i.test(file)) return JSON.parse(bytes.toString().replace(/^\uFEFF/,''));
    if (bytes.toString('ascii',1,4)!=='PNG') throw Error('Invalid PNG');
    const records={};
    for(let i=8;i+12<=bytes.length;){
        const n=bytes.readUInt32BE(i);
        if(i+n+12>bytes.length) throw Error('Truncated PNG');
        if(bytes.toString('ascii',i+4,i+8)==='tEXt'){
            const [k,v]=bytes.toString('latin1',i+8,i+8+n).split('\0');
            if(k==='chara'||k==='ccv3') records[k]=v;
        }
        i+=n+12;
    }
    return JSON.parse(Buffer.from(records.ccv3||records.chara||'','base64').toString());
}
function profiles(scenario){
    const found=[];
    for(const [,turn] of scenario.matchAll(/-- COURT_CONTEXT_V1_START --([\s\S]*?)-- COURT_CONTEXT_V1_END --/g)){
        const body=turn.split(/AVAILABLE CHARACTERS:\s*/i)[1]?.split(/SAVE STATE|~~~COURT/i)[0];
        if(!body) continue;
        let current=null;
        for(const line of body.split(/\r?\n/)){
            const i=line.indexOf(':');
            const head=i>0 ? line.slice(0,i).trim().toLowerCase() : '';
            const r=roster.find(x=>x.aliases.some(a=>a.toLowerCase()===head));
            if(r) {
                current={id:r.id,text:line.trim()};
                found.push(current);
            } else if (['lucy','princess lucienne','lucienne','lucienne althoria'].includes(head)) {
                current=null;
            } else if (current) current.text+='\n'+line;
        }
    }
    return found.map(x=>({...x,text:x.text.trim()})).filter(x=>x.text.split(':').slice(1).join(':').trim());
}
module.exports={readCard,profiles};
if(require.main===module) {
if(process.argv[2]==='--test'){
    for(const r of roster){
        const sample='-- COURT_CONTEXT_V1_START --\nAVAILABLE CHARACTERS:\nLucy: test\n'+r.name+': example\nSAVE STATE\n~~~COURT\n-- COURT_CONTEXT_V1_END --';
        assert.deepEqual(profiles(sample),[{id:r.id,text:r.name+': example'}]);
    }
    assert.deepEqual(profiles('ARRIVAL=MAID'),[]);
    console.log('12 synthetic profile labels and command-only negative test passed.');
    process.exit();
}
const inputs=process.argv.slice(2);
const inbox=path.join(__dirname,'exports');
fs.mkdirSync(inbox,{recursive:true});
const files=new Set();
for(const p of [inbox,...inputs]){
    const items=fs.statSync(p).isDirectory()?fs.readdirSync(p).map(f=>path.join(p,f)):[p];
    for(const f of items) if(/\.(png|json)$/i.test(f)&&fs.statSync(f).isFile()) files.add(path.resolve(f));
}
const archive=[], issues=[];
for(const file of files){
    try{
        const card=readCard(file);
        const scenario=card.data?.scenario??card.scenario;
        if(typeof scenario!=='string'||!scenario.includes('COURT_CONTEXT_V1_START')) throw Error('No court scenario');
        const matches=profiles(scenario);
        archive.push({file,scenario,matches});
        if(!matches.length) issues.push({file,reason:'No recognized visitor profile'});
    }catch(err){issues.push({file,reason:err.message});}
}
const status={};
for(const {id,e,name} of roster){
    const variants=[...new Set(archive.flatMap(a=>a.matches.filter(m=>m.id===id).map(m=>m.text)))];
    const prior=e.comment.includes('captured profile')?e.content.split('\n')[0]:'';
    if(prior&&!variants.includes(prior)) variants.push(prior);
    variants.sort((a,b)=>b.length-a.length);
    if(variants.length){
        e.content=variants[0]+(prior?e.content.slice(prior.length):'');
        e.comment=name+' • captured profile';
    }
    status[id]=variants.length>1?'Review variants, longest used':variants.length?'Profile found':'Summary only';
}
const out=fs.mkdtempSync(path.join(__dirname,'build-'));
for(const [file,data] of Object.entries({'Lucy Court.json':base,'report.json':{status,issues},'sources.json':archive})){
    fs.writeFileSync(path.join(out,file),JSON.stringify(data,null,2));
}
console.table(status);
console.log(out,issues.length,'input warnings. See report.json and sources.json.');
}
