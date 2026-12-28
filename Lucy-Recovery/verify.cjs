// Run with "node Lucy-Recovery/verify.cjs [release-directory] [--installed]".
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const {unzipSync} = require('fflate');
const {home,cardName,bookName,scripts,hash} = require('./finish.cjs');
const {read} = require('../src/character-card-parser.js');
const {TavernCardValidator} = require('../src/validator/TavernCardValidator.js');
const {readWorldInfoFile} = require('../src/endpoints/worldinfo.js');
const {profiles} = require('./rebuild.cjs');
const release = path.resolve(process.argv.slice(2).find(x=>!x.startsWith('--')) || path.join(__dirname,'Release'));
const get = name => fs.readFileSync(path.join(release,name));
const png = get(cardName+'.png');
const card = JSON.parse(read(png));
const world = readWorldInfoFile({worlds:release},bookName,false);
const entries = Object.values(world.entries);
const {replay,roster,direction,seconds,normalizeMode} = require(path.join(release,'lucy-court/mechanics.js'));
const msg = mes=>({is_user:true,mes});
const npc = mes=>({is_user:false,mes});
const script = fs.readFileSync(path.join(__dirname,'../public/scripts/world-info.js'),'utf8').replace(/\r/g,'');
const section = start => {
    const a=script.indexOf(start);
    const b=script.indexOf('\n}',a);
    assert(a>=0 && b>a,start);
    return script.slice(a,b+2);
};
// Run the local app's converter and literal-key matcher with browser dependencies stubbed.
const convert = vm.runInNewContext('('+section('function convertCharacterBook(characterBook)')+')',{
    newWorldInfoEntryTemplate:{}, world_info_position:{before:0,after:1}, world_info_logic:{AND_ANY:0},
    DEFAULT_DEPTH:4,DEFAULT_WEIGHT:100,extension_prompt_roles:{SYSTEM:0},
});
const BufferWI = vm.runInNewContext('('+section('class WorldInfoBuffer {')+')',{
    MAX_SCAN_DEPTH:100,scan_state:{MIN_ACTIVATIONS:2},world_info_case_sensitive:false,world_info_match_whole_words:false,
    parseRegexFromString:needle=>{assert(!needle.startsWith('/'));return null;},
    escapeRegex:str=>str.replace(/[.*+?^$()|[\]\\{}]/g,'\\$&'),
});
function activations(s) {
    const buffer=new BufferWI(['hello'],{});
    buffer.addInject(direction(s));
    return entries.filter(e=>e.constant || e.key.some(k=>buffer.matchKeys(buffer.get(e,0),k,e)));
}
function chunks(png) {return require('png-chunks-extract')(png);}
test('both card specifications, portrait bytes, current sources and standalone JSON',()=>{
    const parts=chunks(png);
    assert.equal(png.readUInt32BE(16),1536);
    assert.equal(png.readUInt32BE(20),1536);
    const pixels=b=>hash(Buffer.concat(chunks(b).filter(t=>t.name==='IDAT').map(t=>Buffer.from(t.data))));
    const original=fs.readFileSync(path.join(home,'characters','STOP TRYING TO FUCK MY GUARD!!!  Lucy.png'));
    assert.equal(pixels(png),pixels(original));
    const text=parts.filter(c=>c.name==='tEXt').map(c=>require('png-chunk-text').decode(c.data));
    const v2=JSON.parse(Buffer.from(text.find(x=>x.keyword==='chara').text,'base64'));
    assert(new TavernCardValidator(v2).validateV2());
    assert(new TavernCardValidator(card).validateV3());
    assert.deepEqual(v2,JSON.parse(get('Character JSON/'+cardName+'.json')));
    assert.deepEqual(card.data,v2.data);
    assert.equal(card.name,'STOP TRYING TO FUCK MY GUARD!!! | Lucy');
    assert.equal(card.data.name,card.name);
    assert.equal(card.data.extensions.world,bookName);
    assert.equal(card.data.character_book.name,bookName);
    assert.equal(card.data.alternate_greetings.length,3);
    assert.doesNotMatch(JSON.stringify(card),/~~~COURT|~~~SCENE|COURT_CONTEXT|REQUIRED OPENING EVENT|SAVE STATE|29449550112|C:\\\\Users/i);
    const originalCard=JSON.parse(read(fs.readFileSync(path.join(home,'characters','STOP TRYING TO FUCK MY GUARD!!!  Lucy1.png'))));
    assert.equal(card.first_mes,originalCard.data.first_mes.split('~~~SCENE')[0].trimEnd());
    assert.equal(card.description,originalCard.data.description);
    assert(originalCard.data.scenario.includes(entries[0].content));
    assert.equal(entries[0].content.length,3293);
    const lib=entries.find(e=>e.extensions.lucy_court.visitor==='LIBRARIAN');
    const libText=profiles(originalCard.data.scenario)[0].text;
    assert.equal(libText.length,1396);
    assert(lib.content.includes(libText));
});
test('original source PNG hashes and all files in player zip',()=>{
    const report=JSON.parse(get('Local evidence.json'));
    for(const record of report.evidence) {
        const local=path.join(home,'characters',record.label);
        if(fs.existsSync(local)) assert.equal(hash(fs.readFileSync(local)),record.sha256);
    }
    const zip=unzipSync(get('Lucy - Althoria kit.zip'));
    assert.equal(Object.keys(zip).length,9);
    for(const [name,bytes] of Object.entries(zip)) assert.equal(hash(bytes),hash(get(name)));
    assert(!Object.keys(zip).some(n=>n.includes('evidence')));
});
test('Loreweaver World Info and embedded import agree across 18 entries',()=>{
    const converted=JSON.parse(JSON.stringify(convert(structuredClone(card.data.character_book))));
    assert.equal(entries.length,18);
    assert.deepEqual(entries.filter(x=>x.constant).map(x=>x.uid),[0,1]);
    for(const [i,entry] of entries.entries()){
        const embedded=converted.entries[i];
        assert.equal(entry.uid,i);
        assert.equal(entry.disable,false);
        assert.equal(entry.position,1);
        assert.equal(entry.depth,10);
        assert.equal(entry.useRegex,false);
        for(const key of Object.keys(entry)){
            if(key==='extensions') assert.deepEqual(embedded.extensions.lucy_court,entry.extensions.lucy_court);
            else assert.deepEqual(embedded[key],entry[key],i+' / '+key);
        }
    }
});
for(const [id,name] of Object.entries(roster)){
    test('visitor '+id+' / selection, profile and World Info activation',()=>{
        const user=msg('ARRIVAL='+id);
        let s=replay([user],'Lucy');
        if(seconds.includes(id)){
            assert.equal(s.reserved,id);
            assert(!seconds.includes(s.arrival));
            s=replay([user,npc('A knock.'),msg('Come in.')],'Lucy');
            assert.equal(s.present.length,2);
            assert.equal(s.reserved,null);
        }
        assert.equal(s.arrival,id);
        const active=activations(s).filter(e=>e.extensions.lucy_court.visitor);
        assert.deepEqual(active.map(e=>e.extensions.lucy_court.visitor).sort(),[...s.present].sort());
        const profile=active.find(e=>e.extensions.lucy_court.visitor===id);
        assert(profile.content.includes(name));
        assert(profile.content.length>500);
        assert(profile.key.includes('ARRIVAL='+id));
        assert(direction(s).includes('Introduce '+name+' now'));
    });
}
test('stable draws across 6000 chats, one-third gate and no second guest first',()=>{
    let n=0;
    const unique=new Set();
    for(let i=0;i<6000;i++){
        const s=replay([msg('Hello')],String(i));
        unique.add(s.arrival);
        assert(!seconds.includes(s.arrival));
        assert.equal(replay([msg('Hello')],String(i)).arrival,s.arrival);
        if(replay([msg('Hello'),msg('Again')],String(i)).arrival) n++;
    }
    assert.equal(unique.size,10);
    assert(n>1800&&n<2200,'actual rolls '+n);
    console.log('Eligible second-turn arrivals: '+n+'/6000');
});
test('caps, reservations, no duplicates and persistent latest mode',()=>{
    const turns=Array.from({length:180},()=>msg('Next'));
    const single=msg('/single ARRIVAL=CULTIST');
    const s=replay([single,...turns]);
    assert.equal(s.seen.length,1);
    assert.equal(s.reserved,'CULTIST');
    assert.equal(replay([single,...turns,msg('/normal')]).arrival,'CULTIST');
    assert.equal(replay(turns).present.length,2);
    const chaos=replay([msg('/single /chaos ARRIVAL=MAID'),...turns]);
    assert.equal(chaos.mode,'CHAOS');
    assert.equal(chaos.present.length,12);
    assert.equal(new Set(chaos.present).size,12);
    assert.equal(replay([msg('ARRIVAL=NONE')]).arrival,null);
    assert.equal(replay([msg('ARRIVAL=MAID'),msg('MODE=SINGLE LEAVE=MAID'),...turns]).present.length,0);
});
test('travel, privacy, location previews, scene markers, alternate greetings and menus',()=>{
    const away=[msg('LOCATION=AWAY'),msg('Hello')];
    assert.equal(replay(away).seen.length,0);
    assert.equal(replay([msg('LUCY=AWAY')]).seen.length,0);
    assert.equal(replay([msg('MENU')]).turn,0);
    const theatre=['GARDENS','SQUARE','LIBRARY'];
    for (const [i,k] of theatre.entries()) {
        const alt=npc(card.data.alternate_greetings[i]);
        assert.equal(replay([alt,msg('Hello')]).place,k);
        const s=replay([msg('PLAY '+k)]);
        assert.equal(s.preview,['ROYAL_DOCTOR','MERCHANT','LIBRARIAN'][i]);
        assert.equal(s.arrival,null);
        assert.equal(s.seen.length,0);
        assert(activations(s).some(e=>e.extensions.lucy_court.place===k));
    }
    assert.equal(replay([msg('PLAY COURT')]).arrival,'MAID');
    const visit=replay([msg('ARRIVAL=MAID'),npc('<!--ALTHORIA|L=LIBRARY|C=LUCY,LIBRARIAN|-->')]);
    assert.equal(visit.place,'LIBRARY');
    assert.deepEqual(visit.present,['LIBRARIAN']);
    assert.equal(visit.arrival,null);
    const empty=replay([npc('~~~SCENE|V=3|L=Throne room|C=-|'),msg('Hello')]);
    assert.equal(empty.lucy,false);
    assert.equal(empty.arrival,null);
    assert(!direction(replay([npc('<!--ALTHORIA|L=Injected text|C=bad input|-->')])).includes('Injected text'));
});
test('multiline export, two profiles, save state isolation and unrelated snapshot',()=>{
    const sample='-- COURT_CONTEXT_V1_START --\nAVAILABLE CHARACTERS:\nLucy: hello\nPalace Maid: A\nmore\nRoyal Doctor: B\nextra\nSAVE STATE\n~~~COURT\n-- COURT_CONTEXT_V1_END --';
    assert.deepEqual(profiles(sample),[{id:'MAID',text:'Palace Maid: A\nmore'},{id:'ROYAL_DOCTOR',text:'Royal Doctor: B\nextra'}]);
    assert.deepEqual(profiles('ARRIVAL=MAID'),[]);
    assert.equal(normalizeMode('/chaos ARRIVAL=MAID'),'MODE=CHAOS ARRIVAL=MAID');
    assert.equal(normalizeMode('/single'),'MODE=SINGLE');
    assert.equal(normalizeMode('/help'),'/help');
});
test('host event integration, draft controls, swipe replay, fallback, cross-chat isolation',async()=>{
    const elements = new Map();
    class Element extends EventTarget {
        value='';
        children=[];
        append(...nodes){this.children.push(...nodes);}
        before(node){elements.set(node.id,node);}
        replaceChildren(...nodes){this.children=nodes;}
        focus(){}
        setAttribute(label,value){this[label]=value;}
        remove(){elements.delete(this.id);}
    }
    const box=new Element();
    elements.set('send_textarea',box);
    elements.set('send_form',new Element());
    globalThis.document={getElementById:id=>elements.get(id),createElement:()=>new Element()};
    globalThis.Option=class {constructor(label,value){this.label=label;this.value=value;}};
    const events=new (require('node:events').EventEmitter)();
    const c={characters:[card,{data:{extensions:{}}}],characterId:0,groupId:null,chatId:'A',
        chat:[npc(card.data.first_mes)],eventSource:events,eventTypes:new Proxy({},{get:(_,k)=>k}),
        getWorldInfoNames:()=>[bookName],extensionPrompts:{},
        setExtensionPrompt(k,value,position,depth,scan,role,filter){this.extensionPrompts[k]={value,position,depth,scan,role,filter};},
    };
    globalThis.SillyTavern={getContext:()=>c};
    const manifest=JSON.parse(get('lucy-court/manifest.json'));
    await import(require('node:url').pathToFileURL(path.join(release,'lucy-court',manifest.js)).href);
    const run=type=>globalThis[manifest.generate_interceptor](c.chat,8192,()=>{},type);
    const panel=()=>elements.get('lucy-althoria-controls');
    const prompt=()=>c.extensionPrompts.lucy_court_althoria;
    assert(panel());
    const choices=panel().children[1].children[0];
    assert.equal(choices.children.length,14);
    box.value='I am listening.';
    choices.value='MAID';
    choices.dispatchEvent(new Event('change'));
    assert.equal(box.value,'I am listening. ARRIVAL=MAID');
    assert.equal(c.chat.length,1);
    box.value='/chaos ARRIVAL=MAID';
    events.emit('GENERATION_STARTED','normal',{},false);
    assert.equal(box.value,'MODE=CHAOS ARRIVAL=MAID');
    c.chat.push(msg(box.value));
    run('normal');
    assert(prompt().scan && prompt().filter());
    assert.equal(prompt().position,1);
    assert.equal(prompt().depth,0);
    assert.match(prompt().value,/Introduce Palace Maid now/);
    assert.match(prompt().value,/Mode CHAOS/);
    const original=prompt().value;
    c.chat.push(npc('A delivery.'));
    run('swipe');
    assert.equal(prompt().value,original);
    run('continue');
    assert.doesNotMatch(prompt().value,/Introduce Palace Maid/);
    run('quiet');
    assert.equal(prompt().value,'');
    c.getWorldInfoNames=()=>[];
    run('normal');
    assert(prompt().value.includes(entries[0].content));
    assert(prompt().value.includes(entries[2].content));
    assert(!prompt().value.includes(entries[3].content));
    c.chatId='B';
    assert.equal(prompt().filter(),false);
    c.groupId='other';
    run('normal');
    assert.equal(prompt().value,'');
    c.groupId=null;
    c.characterId=1;
    events.emit('CHAT_CHANGED');
    assert(!panel());
    box.value='/chaos ARRIVAL=MAID';
    events.emit('GENERATION_STARTED','normal',{},false);
    run('normal');
    assert.equal(prompt().value,'');
    assert.equal(box.value,'/chaos ARRIVAL=MAID');
});
if(process.argv.includes('--installed')) test('profile installation and source copies match the release',()=>{
    for(const [name,dir] of [[cardName+'.png','characters'],[bookName+'.json','worlds'],...scripts.map(n=>['lucy-court/'+n,'extensions'])]) {
        assert.equal(hash(get(name)),hash(fs.readFileSync(path.join(home,dir,name))));
    }
    assert.deepEqual(readWorldInfoFile({worlds:path.join(home,'worlds')},bookName,false),world);
});
