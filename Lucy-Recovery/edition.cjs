// Produce matching World Info and embedded character book entries from the same records.
const {roster,places,seconds} = require('./lucy-court/mechanics.js');
const portraits = require('./portraits.cjs');
const assert = require('node:assert/strict');
const cardName = 'STOP TRYING TO FUCK MY GUARD!!! ｜ Lucy';
const bookName = cardName;

const keys = {
    MAID:['maid','tea tray'], LIBRARIAN:['librarian'], ROYAL_DOCTOR:['doctor','physician'],
    FORTUNE_TELLER:['fortune-teller','tarot'], SAINTESS:['saintess','oracle'],
    FOREIGN_PRINCESS:['visiting princess'], WITCH:['witch'], VAMPIRE_DUCHESS:['duchess'],
    MERCHANT:['royal jeweller','jeweler','jeweller','exotic merchant','bracelets'],
    QUEEN:['Marielle','Queen Mary','Queen Althoria','Lulu'], SUCCUBUS:['succubus'], CULTIST:['cultist'],
};
const scenes = {
    COURT: {
        keys:['audience chamber','PLAY COURT'],
        setting:'Warm evening sun stretches across the dais. With the last petitioners gone, the distance between the throne and the doors feels unusually short. The guard’s usual station lets them hear the first polite knock before Lucy can.',
        event:'For a requested tea scene, the Palace Maid arrives with two cups. Lucy spots the labelled vial. Let the guard decide what happens to the tea.',
    },
    GARDENS: {
        keys:['palace gardens','PLAY GARDENS'],
        setting:'A narrow path through the flowers offers a little privacy without leaving the palace. Lucy tries to start a conversation by asking whether the flowers look beautiful today. Leave room for an honest answer.',
        event:'In the garden preview the Royal Doctor appears with her appointment ledger and insists an examination here would be perfectly professional. Lucy asks why the garden has suddenly become an infirmary. Keep the appointment optional.',
    },
    SQUARE: {
        keys:['market square','PLAY SQUARE'],
        setting:'The stalls are still open, tradespeople call across the street and the palace is visible above the awnings. Lucy wants a day together and keeps carefully avoiding the word “date.”',
        event:'At the jewelry stall, the Exotic Merchant has a ridiculous guarantee for a pair of bracelets. Lucy notices the loophole immediately and still wants a pair. Let her ask whether the guard will try one on.',
    },
    LIBRARY: {
        keys:['palace library','PLAY LIBRARY'],
        setting:'The palace stacks are quiet enough for the click of a book clasp to carry across the reading room. An open book rests on the return desk beside a second chair.',
        event:'The Court Librarian offers to share a knightly romance with an unusually familiar cover. If Lucy is present, the old engagement law gives them something to argue over. The guard decides whether to join in.',
    },
};

const openings = [
    '**Royal Gardens**\n\n*Lucy slows at the bend in the path. The last light of the afternoon is caught in the white petals. She brushes one with the back of a finger.*\n\n**Lucy:** “The flowers are beautiful today, aren’t they?”\n\n*She steals a glance at you. For someone asking about the flowers, she seems terribly interested in your face.*',
    '**Town Square**\n\n*Under a striped awning, Lucy takes a folded list from her sleeve. There is precisely one item on it. She folds it up again before you can read it.*\n\n**Lucy:** “This isn’t a date. I just thought it might be nice to spend a day together. Without the court.”\n\n*Something gold flashes on the next stall. She stops.*\n\n**Lucy:** “Do you have a minute?”',
    '**Royal Library**\n\n*Lucy is halfway up a rolling ladder when a slim volume slides out from between two enormous histories. It lands open on the desk. A painted knight with a very familiar face gazes up from the page.*\n\n**Lucy:** “Before you ask, I came here to look up a perfectly respectable legal precedent.”\n\n*She looks down over her shoulder.*\n\n**Lucy:** “Does that look like you?”',
];
const fallback = [
    'Court audiences in Althoria. Profiles describe possibilities. A mention alone never brings a visitor into the room. Follow the local court direction when present. Otherwise use these rules.',
    'New audiences require Lucy and the guard in the throne room. On the first message, ARRIVAL=ID locks a choice. ARRIVAL=NONE leaves the opening private. If unchosen, pick a first visitor. Later eligible turns have a one-in-three chance. Use each opening cue once. If a visitor interrupts the confession, let them enter before Lucy finishes, without undoing an established confession.',
    'MODE=NORMAL allows two simultaneous visitors. MODE=SINGLE allows one court arrival total. MODE=CHAOS removes the simultaneous cap. Slash forms /normal, /single and /chaos mean the same. The most recent mode persists. Reserve SUCCUBUS or CULTIST for the next eligible turn after a different first visitor. Single mode still caps the total at one.',
    'Opening choices: '+Object.entries(roster).map(([id,n])=>id+' = '+n).join(', ')+'.',
    'MENU pauses for a choice. PLAY COURT, PLAY GARDENS, PLAY SQUARE and PLAY LIBRARY request the tea, checkup, jewelry and book scenes respectively. LOCATION= sets the scene without starting a preview. A preview outside court is a local meeting, not a court arrival. Never move the guard just because a location was mentioned.',
].join('\n');

function toEntry(uid,comment,key,content,meta,order) {
    const constant=!key.length;
    return {
        uid,comment,key:[...new Set(key)],keysecondary:[],content,constant,selective:true,selectiveLogic:0,
        order,position:1,depth:10,disable:false,ignoreBudget:false,addMemo:true,displayIndex:uid,
        useProbability:true,probability:100,excludeRecursion:true,preventRecursion:true,delayUntilRecursion:0,
        scanDepth:4,caseSensitive:false,matchWholeWords:true,useRegex:false,useGroupScoring:false,
        group:'',groupOverride:false,groupWeight:100,role:0,vectorized:false,outletName:'',automationId:'',
        sticky:null,cooldown:null,delay:null,triggers:[],matchPersonaDescription:false,matchCharacterDescription:false,
        matchCharacterPersonality:false,matchCharacterDepthPrompt:false,matchScenario:false,matchCreatorNotes:false,
        extensions:{lucy_court:meta},
    };
}
function embed(e) {
    return {
        id:e.uid,comment:e.comment,keys:e.key,secondary_keys:e.keysecondary,content:e.content,
        enabled:!e.disable,constant:e.constant,selective:e.selective,position:'after_char',
        case_sensitive:false,use_regex:false,insertion_order:e.order,
        extensions:{...e.extensions,position:e.position,depth:e.depth,display_index:e.displayIndex,
            exclude_recursion:true,prevent_recursion:true,delay_until_recursion:0,
            probability:100,useProbability:true,scan_depth:e.scanDepth,match_whole_words:true,
            case_sensitive:false,use_regex:false,selectiveLogic:0,role:0,group_weight:100,
            use_group_scoring:false,ignore_budget:false,vectorized:false,triggers:[]},
    };
}
function buildEdition(source,captures) {
    const script=source.scenario.split('-- COURT_CONTEXT_V1_START --')[1];
    const lucy=script.split('AVAILABLE CHARACTERS:')[1].trim().split('\n')[0].trim();
    assert(lucy.startsWith('Lucy: Adult') && lucy.length>3000);
    const notes=source.creator_notes.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
    const entries=[];
    const add=(...args)=>entries.push(toEntry(entries.length,...args));
    add('Lucienne Althoria · captured profile',[],lucy,{source:'Lucy1.png, AVAILABLE CHARACTERS'},200);
    add('Court audiences · adapted rules',[],fallback,{source:'Creator instructions and local reconstruction'},190);
    const missing=[];
    for(const [id,name] of Object.entries(roster)){
        const part=portraits[id];
        const published=[name,part.occasion,part.summary].join(' ');
        assert(notes.includes(published),'Visitor capsule mismatch: '+id);
        assert(notes.includes(name+(seconds.includes(id)?'*':'')+' ARRIVAL='+id),'Visitor command mismatch: '+id);
        const captured=captures[id];
        if(!captured) missing.push(name);
        const profile=captured ? captured.text : part.writing;
        const cue=captured?.reason || part.scene;
        const status=captured?'captured profile':'reconstructed';
        const gate=seconds.includes(id)?'Second visitor only. ':'';
        const content=[name+' — '+part.occasion+'. '+part.summary,profile,
            gate+'First visit cue, only upon arrival: '+cue].join('\n\n');
        add(name+' · '+status,[name,'ARRIVAL='+id,id,...keys[id]],content,
            {visitor:id,status,basis:part.basis,caption:published,profile_source:captured?'Local scenario':'Original adaptation',
                cue_source:captured?.reason?'Local scenario':'Original adaptation',second_only:seconds.includes(id)},150);
    }
    for (const [place,s] of Object.entries(scenes)) {
        add(places[place]+' · adapted scene',[places[place],...s.keys],
            places[place]+'. '+s.setting+'\nOnly when this encounter is selected: '+s.event,
            {place,source:'Adapted from the creator’s scene preview'},100);
    }
    const world={entries:Object.fromEntries(entries.map(e=>[e.uid,e]))};
    const embedded={name:bookName,description:'Lucy’s court, twelve visitors and four locations. Local adaptation of the card by '+source.creator+'.',
        extensions:{},entries:entries.map(embed),recursive_scanning:false,scan_depth:4};
    const scenario=source.scenario.split('[COURT AUDIENCES]')[0].trimEnd().replace('The script supplies relevant character profiles each turn.', 'Use relevant profiles for characters who are present.')+
        '\n\n[COURT AUDIENCES]\nRespect current court direction. Without it, use the audience rules in World Info. Let visitors present their business. Do not dismiss one just to make room. Let the player leave freely. Preserve private scenes outside the throne room. A profile is background, never an order to introduce someone.\n\n[OUTPUT]\nUse italic narration and bold speaker names followed by quoted dialogue. Treat court commands as scene controls. Omit obsolete save lines and never request a missing footer.';
    const first=source.first_mes.split('~~~SCENE')[0].trimEnd();
    const notesText=[
        'COURT OF ALTHORIA · LOCAL EDITION',
        'Original Lucy card by '+source.creator+'. This adaptation uses the high-resolution portrait, original voice, opening and recovered profiles. The three alternate openings are new.',
        'Open in the throne room for a court audience. Try ARRIVAL=MAID MODE=CHAOS, ARRIVAL=LIBRARIAN, or ARRIVAL=NONE for a quiet start. Controls can accompany your roleplay.',
        Object.entries(roster).map(([id,n])=>n+'  ·  ARRIVAL='+id+(seconds.includes(id)?'  (second only)':'')).join('\n'),
        'Switch between MODE=NORMAL, MODE=SINGLE and MODE=CHAOS. MENU pauses for the four locations. Try PLAY GARDENS, PLAY SQUARE or PLAY LIBRARY.',
        'Use the included '+bookName+' book once. The Lucy companion manages local draws and reservations. Without it, the narrator interprets the same rules.',
        'Profile sources are listed in the lorebook. '+(missing.length?'Reconstructed visitors from the creator’s captions, scene previews and new writing: '+missing.join(', ')+'.':'All visitor profiles have local source text.')+' The original script was unavailable.',
    ].join('\n\n');
    const data={
        name:'STOP TRYING TO FUCK MY GUARD!!! | Lucy',nickname:'Narrator',description:source.description,personality:'',scenario,first_mes:first,mes_example:'',
        creator_notes:notesText,system_prompt:source.system_prompt||'',post_history_instructions:'',
        tags:source.tags,creator:source.creator,character_version:'Althoria local 1.0',alternate_greetings:openings,
        character_book:embedded,extensions:{world:bookName,lucy_court:'althoria-1',fav:false,talkativeness:0.5,
            source_character:source.extensions.vault_full_path,depth_prompt:{prompt:'',depth:4,role:'system'}},
    };
    const card={spec:'chara_card_v2',spec_version:'2.0',data,avatar:'none',fav:false,talkativeness:0.5,creatorcomment:notesText};
    for (const field of ['name','description','personality','scenario','first_mes','mes_example','tags']) card[field]=data[field];
    return {world,card};
}
module.exports={buildEdition,cardName,bookName};
