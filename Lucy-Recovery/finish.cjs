// Run from Loreweaver with Node 22.12+  |  node Lucy-Recovery/finish.cjs [more Lucy PNGs or JSONs]
// Local exports only. Produces a new release folder. Installation is a separate, additive step.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {readCard,profiles} = require('./rebuild.cjs');
const {buildEdition,cardName,bookName} = require('./edition.cjs');
const {roster} = require('./lucy-court/mechanics.js');
const {write,read} = require('../src/character-card-parser.js');
const {TavernCardValidator} = require('../src/validator/TavernCardValidator.js');
const {zipSync} = require('fflate');
const root=path.resolve(__dirname,'..');
const home=path.join(root,'data','default-user');
const original='STOP TRYING TO FUCK MY GUARD!!!  Lucy';
const json=x=>JSON.stringify(x,null,2)+'\n';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const scripts=['manifest.json','index.js','mechanics.js','style.css'];
function inputFiles(extra){
    const inputs=[path.join(home,'characters',original+'1.png'),path.join(home,'characters',original+'.png'),
        path.join(__dirname,'exports'),...extra];
    const files=new Set();
    for(const name of inputs){
        const file=path.resolve(name);
        if(!fs.existsSync(file)) {
            if(extra.includes(name)) throw Error('Input not found: '+name);
            continue;
        }
        const items=fs.statSync(file).isDirectory()?fs.readdirSync(file).map(x=>path.join(file,x)):[file];
        for(const f of items) if(/\.(png|json)$/i.test(f)&&fs.statSync(f).isFile()) files.add(f);
    }
    return [...files];
}
function recover(extra) {
    let portrait,source;
    const evidence=[],variants={},issues=[];
    const sourceId='bb5c41c0-1b0a-4b43-b1ea-aeead9b2714e';
    for(const file of inputFiles(extra)) {
        const label=path.basename(file);
        let card;
        try {card=readCard(file);} catch(e){issues.push([label,'Unreadable export: '+e.message]);continue;}
        const d=card?.data||card;
        const scenario=d?.scenario;
        if(typeof scenario!=='string'||!scenario.includes('COURT_CONTEXT_V1_START')||
          !(scenario.includes('Lucienne')||d.extensions?.vault_full_path===sourceId||/lucy|althoria|guard/i.test(d.name||'')||scenario.includes('Lucy: Adult crown princess'))){
            issues.push([label,'No Lucy court snapshot.']);continue;
        }
        if(d.extensions?.vault_full_path && d.extensions.vault_full_path!==sourceId) {
            issues.push([label,'Different character.']);continue;
        }
        const bytes=fs.readFileSync(file);
        if(label===original+'1.png' && d.extensions?.vault_full_path===sourceId && !source) source=d;
        if(/\.png$/i.test(label)&&[original+'.png',original+'1.png'].includes(label)){
            const area=bytes.readUInt32BE(16)*bytes.readUInt32BE(20);
            if(!portrait||area>portrait.area) portrait={area,bytes,label};
        }
        const matches=[];
        for(const [block] of scenario.matchAll(/-- COURT_CONTEXT_V1_START --[\s\S]*?-- COURT_CONTEXT_V1_END --/g)){
            const found=profiles(block);
            const reason=block.match(/^\s*Arrival reason:\s*(.+)$/mi)?.[1].trim();
            for(const m of found) {
                const item={...m,source:label};
                if(reason && found.length===1 && block.toLowerCase().includes('event: '+roster[m.id].toLowerCase()+' arrives')) item.reason=reason;
                const list=variants[m.id]??=[];
                if(!list.some(v=>v.text===m.text)) list.push(item);
                matches.push(m.id);
            }
        }
        evidence.push({label,sha256:hash(bytes),matches,scenario});
    }
    assert(source&&portrait,'Missing Lucy1.png in the character library. No output written.');
    const captures={},summary=[];
    for(const [id,name] of Object.entries(roster)){
        const opts=variants[id]||[];
        // Keep alternatives in the report. Never replace a full record with a shorter partial one.
        opts.sort((a,b)=>b.text.length-a.text.length);
        if(opts.length) captures[id]=opts[0];
        summary.push({id,name,source:opts[0]?.source||'Reconstructed from creator notes',length:opts[0]?.text.length||0,variants:opts.length});
    }
    return {source,portrait,captures,report:{summary,evidence,variants,issues}};
}
function makeFiles(extra) {
    const {source,portrait,captures,report}=recover(extra);
    const {card,world}=buildEdition(source,captures);
    const image=write(portrait.bytes,JSON.stringify(card));
    const back=JSON.parse(read(image));
    assert(new TavernCardValidator(card).validateV2());
    assert(new TavernCardValidator(back).validateV3());
    assert.deepEqual(back.data,card.data);
    assert(!/~~~(SCENE|COURT)|COURT_CONTEXT_V1|REQUIRED OPENING EVENT|SAVE STATE/.test(JSON.stringify(back)));
    assert.equal(card.data.character_book.entries.length,18);
    const files={
        [cardName+'.png']:image,
        [bookName+'.json']:Buffer.from(json(world)),
        ['Character JSON/'+cardName+'.json']:Buffer.from(json(card)),
        ['README.md']:fs.readFileSync(path.join(__dirname,'PLAY.md')),
    };
    for(const script of scripts) files['lucy-court/'+script]=fs.readFileSync(path.join(__dirname,'lucy-court',script));
    const rows=report.summary.map(({name,source,length,variants})=>'| '+name+' | '+source+' | '+(length||'—')+' | '+variants+' |');
    files['Sources.md']=Buffer.from([
        '# Court of Althoria · source record','',
        'Original card by '+source.creator+'. The earliest portrait used here comes from '+portrait.label+'. The scene previews and visitor captions are from the card’s creator notes.',
        '', 'The full Lucy profile and the base voice come from Lucy1.png. The first greeting retains its original prose. The save lines and obsolete script instructions are omitted. The alternate greetings and scene logic were written for this edition.',
        '', 'The export column identifies verbatim profile text. Each visitor also has a published caption and a first-visit cue. Cues are adaptations unless identified as captured in the entry metadata. A reconstructed entry has no recovered profile length. If several variants exist, the longest is used.','',
        '| Visitor | Export or basis | Profile characters | Variants |','|---|---|---:|---:|',...rows,'',
        'Royal Gardens, Town Square, Royal Library and Throne Room draw on the four preview scenes. The maid’s tray, the appointment, the matched bracelets and the knight on a book cover come from those scenes. New details and dialogue are an adaptation. The original executable script was unavailable.',
        '', 'The local companion uses reproducible draws, a fresh first visitor and no automatic repeat visits. This is a local interpretation of the advertised modes. No JanitorAI connection is needed.','',
    ].join('\n'));
    return {files,report,world,card};
}
function release(extra){
    const {files,report}=makeFiles(extra);
    const folder=path.join(__dirname,'Release');
    const out=fs.existsSync(folder)?fs.mkdtempSync(folder+'-'):folder;
    fs.mkdirSync(out,{recursive:true});
    const save=(name,data)=>{
        const f=path.join(out,name);
        fs.mkdirSync(path.dirname(f),{recursive:true});
        fs.writeFileSync(f,data,{flag:'wx'});
    };
    for(const [name,data] of Object.entries(files)) save(name,data);
    // Keep raw evidence separate and local. The player ZIP contains only playable files and guides.
    save('Local evidence.json',json(report));
    save('Lucy - Althoria kit.zip',zipSync(files,{level:6}));
    console.table(report.summary);
    console.log('Release:',out,'\nInput issues:',report.issues);
    return out;
}
module.exports={makeFiles,recover,release,home,cardName,bookName,scripts,hash};
if(require.main===module) release(process.argv.slice(2));
