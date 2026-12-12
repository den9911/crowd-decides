const MAX_DATE=8_640_000_000_000_000;
const invalid=()=>new Error('Invalid stored poll option identity');

/** The immutable option key is (poll id, zero-based position), never its display label. */
export function storedTextOptions(raw,mode) {
  // JSON.stringify of six 80-code-unit strings fits even with escaped code units.
  if(typeof raw!=='string'||raw.length>4096)throw invalid();
  const options=JSON.parse(raw);
  if(!Array.isArray(options))throw invalid();
  if(mode==='meeting'){
    if(options.length!==0)throw invalid();
  }else if(options.length<2||options.length>6||
    options.some(option=>typeof option!=='string'||option.length<1||option.length>80))throw invalid();
  return options;
}

/** Bounded persistence adapter; do not repair holes by silently renumbering slots. */
export function readStoredPollOptions(db,poll,mode) {
  const options=storedTextOptions(poll.options,mode);
  if(mode!=='meeting')return {options,slots:null};
  const rows=db.prepare('SELECT position,starts_at FROM poll_meeting_slots WHERE poll_id=? ORDER BY position LIMIT 7').all(poll.id);
  if(rows.length<2||rows.length>6||rows.some((row,index)=>
    row.position!==index||!Number.isSafeInteger(row.starts_at)||row.starts_at<=0||
    row.starts_at>MAX_DATE||(index>0&&rows[index-1].starts_at>=row.starts_at)))throw invalid();
  return {options,slots:rows.map(row=>row.starts_at)};
}

/** Validate exposed ballot indices without reading aggregates of a hidden poll. */
export function storedPollChoice(own,mode,size) {
  if(!own)return null;
  const valid=index=>Number.isInteger(index)&&index>=0&&index<size;
  if(mode==='multiple'){
    if(typeof own.choices!=='string'||own.choices.length>32)throw invalid();
    const choices=JSON.parse(own.choices);
    if(!Array.isArray(choices)||choices.length<1||choices.length>size||
      choices.some((index,i)=>!valid(index)||(i>0&&choices[i-1]>=index)))throw invalid();
    return choices;
  }
  if(mode==='meeting'){
    if(!valid(own.slot_index))throw invalid();
    return String(own.slot_index);
  }
  if(typeof own.choice!=='string'||!(/^[0-5]$/).test(own.choice)||!valid(Number(own.choice)))throw invalid();
  return own.choice;
}

export function checkedPollCounts(counts,size) {
  if(counts===null)return null;
  const seen=new Set();
  for(const row of counts){
    if(typeof row.choice!=='string'||!(/^[0-5]$/).test(row.choice)||
      Number(row.choice)>=size||seen.has(row.choice)||!Number.isSafeInteger(row.count)||row.count<1)throw invalid();
    seen.add(row.choice);
  }
  return counts;
}
