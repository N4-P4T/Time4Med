/** Time4Med Apps Script release 2026-10-29
 * Bound to the existing Time4Med_DB spreadsheet or configure SPREADSHEET_ID.
 * Deploy as Web App: execute as owner, accessible to anyone; all methods
 * enforce email OTP authorization against Users. DO NOT expose secret keys.
 */
const T4M = Object.freeze({
  spreadsheet: '1pU1YnZUHrxTxxCDnoNx5Xmaosh-d4H92BUXQwQYQg8I',
  tz: 'Asia/Bangkok',
  // Public Web App URL only. Never put DEVICE_API_KEY here.
  website: 'https://n4-p4t.github.io/Time4Med/',
  patients: {'P001':1,'P002':2,'P003':3},
  meal: {1:'ก่อนอาหารเช้า',2:'หลังอาหารเช้า',3:'ก่อนอาหารกลางวัน',4:'หลังอาหารกลางวัน',5:'ก่อนอาหารเย็น',6:'หลังอาหารเย็น',7:'ก่อนนอน'},
  cols: {Users:4, Patients:4, Medicines:4, Schedules:4, IntakeLog:4,
    Devices:4, ActivityLog:4, ImageIndex:4, NotificationLog:4, MealMedicines:1}
});
function doGet(e) {
  // Dedicated, origin-bound RPC bridge for the GitHub Pages caregiver UI.
  // Public page traffic never exposes DEVICE_API_KEY, LINE tokens or spreadsheet credentials.
  if(e && e.parameter && e.parameter.bridge === '1') {
    const channel = String(e.parameter.channel || '');
    if(!/^[a-zA-Z0-9_-]{24,96}$/.test(channel))
      return HtmlService.createHtmlOutput('Invalid bridge channel');
    const template = HtmlService.createTemplateFromFile('Bridge');
    template.channel = channel;
    return template.evaluate().setTitle('Time4Med secure bridge')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  }
  return HtmlService.createHtmlOutputFromFile('Index').setTitle('Time4Med | ระบบดูแลการใช้ยา')
    .addMetaTag('viewport','width=device-width, initial-scale=1');
}
function props_() { return PropertiesService.getScriptProperties(); }
// Use the actual deployed /exec URL; avoid extra script properties for this public link.
function time4medWebsiteUrl_() { return T4M.website; }
function db_() {
  return SpreadsheetApp.openById(props_().getProperty('SPREADSHEET_ID') || T4M.spreadsheet);
}
function tzNow_() { return Utilities.formatDate(new Date(),T4M.tz,'yyyy-MM-dd HH:mm:ss'); }
function stamp_() { return new Date().toISOString(); }
function str_(v) { return String(v == null ? '' : v).trim(); }
function upper_(v) { return str_(v).toUpperCase(); }
function active_(v) { return ['TRUE','YES','1','ACTIVE','ON'].includes(upper_(v)); }
function sha_(value) {
  const bytes=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,String(value));
  return bytes.map(b=>('0'+(b&255).toString(16)).slice(-2)).join('');
}
function assert_(condition,message) { if(!condition) throw new Error(message); }
function email_(v) { return str_(v).toLowerCase(); }
function sheet_(name) {
  const sheet=db_().getSheetByName(name);assert_(sheet,'ไม่พบชีต '+name);return sheet;
}
function grid_(name) {
  const sheet=sheet_(name),row=T4M.cols[name]||1;
  const lastCol=sheet.getLastColumn(),lastRow=sheet.getLastRow();
  const keys=sheet.getRange(row,1,1,lastCol).getDisplayValues()[0].map(str_);
  const values=lastRow>row?sheet.getRange(row+1,1,lastRow-row,lastCol).getDisplayValues():[];
  return {sheet,keys,rows:values.map((cells,i)=>({index:row+i+1,cells,data:Object.fromEntries(keys.map((k,j)=>[k,cells[j]||'']))})).filter(x=>x.cells.some(str_))};
}
function userForEmail_(address) {
  const u=grid_('Users').rows.find(x=>email_(x.data.email)===email_(address) && upper_(x.data.status)==='ACTIVE');
  if(!u) return null;
  const storedRole=upper_(u.data.role);
  // Unknown roles must never become an authorized caregiver by default.
  if(!['ADMIN','CAREGIVER','USER'].includes(storedRole)) return null;
  const role=storedRole==='ADMIN'?'ADMIN':'CAREGIVER';
  const patientIds=role==='ADMIN'?Object.keys(T4M.patients):str_(u.data.patient_id).toUpperCase().split(/[,;\s]+/).filter(p=>p in T4M.patients);
  if(role==='CAREGIVER' && !patientIds.length) return null;
  return {id:u.data.user_id,email:email_(u.data.email),name:u.data.display_name||u.data.email,role,patientIds,
    lineId:str_(u.data.line_user_id),lineEnabled:active_(u.data.notification_enabled)};
}
function requestOtp(address) {
  const email=email_(address),user=userForEmail_(email);
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !user)
    return {ok:true,message:'หากอีเมลได้รับสิทธิ์ ระบบจะส่งรหัสไปยังกล่องจดหมาย'};
  const cache=CacheService.getScriptCache(),rateKey='otp-rate:'+sha_(email);
  const count=Number(cache.get(rateKey)||0);
  if(count>=4) throw new Error('ขอรหัสบ่อยเกินไป กรุณาลองอีกครั้งภายหลัง');
  cache.put(rateKey,String(count+1),3600);
  const code=String(100000 + (parseInt(Utilities.getUuid().replace(/-/g,'').slice(0,8),16)%900000));
  cache.put('otp:'+sha_(email),JSON.stringify({hash:sha_(code),tries:0}),600);
  MailApp.sendEmail(email,'Time4Med — รหัสเข้าสู่ระบบ',
    'รหัสเข้าสู่ระบบ Time4Med: '+code+'\nรหัสใช้ได้ 10 นาที หากไม่ได้ร้องขอสามารถละเว้นอีเมลนี้');
  return {ok:true,message:'หากอีเมลได้รับสิทธิ์ ระบบจะส่งรหัสไปยังกล่องจดหมาย'};
}
function verifyOtp(address,code) {
  const email=email_(address),cache=CacheService.getScriptCache(),key='otp:'+sha_(email);
  const saved=cache.get(key),user=userForEmail_(email);
  assert_(saved && user,'รหัสหมดอายุหรือบัญชีไม่มีสิทธิ์');
  const record=JSON.parse(saved);
  assert_(record.tries<5,'ลองรหัสผิดเกินกำหนด กรุณาขอรหัสใหม่');
  if(record.hash!==sha_(str_(code))){
    record.tries++;cache.put(key,JSON.stringify(record),600);throw new Error('รหัสไม่ถูกต้อง');
  }
  cache.remove(key);
  const token=Utilities.getUuid()+Utilities.getUuid();
  cache.put('sess:'+sha_(token),email,21600);
  return {token,user:publicUser_(user)};
}
function publicUser_(u) { return {email:u.email,name:u.name,role:u.role,patientIds:u.patientIds}; }
function session_(token) {
  assert_(typeof token==='string' && token.length>=40,'กรุณาเข้าสู่ระบบ');
  const email=CacheService.getScriptCache().get('sess:'+sha_(token));
  const user=email && userForEmail_(email);
  assert_(user,'หมดเวลาหรือบัญชีไม่มีสิทธิ์ กรุณาเข้าสู่ระบบอีกครั้ง');
  return user;
}
function logout(token) { if(typeof token==='string')CacheService.getScriptCache().remove('sess:'+sha_(token));return true; }
function can_(user,patientId) { return user.role==='ADMIN'||user.patientIds.includes(str_(patientId)); }
function needAdmin_(user) { assert_(user.role==='ADMIN','เฉพาะแอดมินเท่านั้น'); }
function fixedShelf_(patientId) { return T4M.patients[patientId]||null; }
function patientIdOf_(d) { return str_(d.patient_id||'').toUpperCase(); }
// Sheets can display a correctly entered 08:05 as 8:05 depending on the cell format.
// Canonicalize valid 24-hour values before comparing schedules or sending them to devices.
function normalizedTime_(value) {
  const match=/^(\d{1,2}):([0-5]\d)(?::00)?$/.exec(str_(value));
  if(!match || Number(match[1])>23) return '';
  return String(Number(match[1])).padStart(2,'0')+':'+match[2];
}
function safeMedicine_(d) {
  const p=patientIdOf_(d);return {
    id:str_(d.record_id), patientId:p, patient:str_(d.patient),name:str_(d.name),
    mealType:Number(d.meal_type)||0,meal:T4M.meal[Number(d.meal_type)]||'—',
    time:normalizedTime_(d.reminder_time),days:str_(d.reminder_days),instruction:str_(d.instruction),
    stock:str_(d.stock_status),active:active_(d.is_active),kind:str_(d.kind),
    shelf:fixedShelf_(p),demo:/^(TEST|DEMO|LINECHECK)[_\s-]/i.test(str_(d.name)) ||
      /^(TEST|DEMO|LINECHECK)[_\s-]/i.test(str_(d.record_id))
  };
}
function isoLocal_(s) { return str_(s).replace('T',' ').slice(0,19); }
function bootstrap(token) {
  const user=session_(token);
  const patients=grid_('Patients').rows.map(x=>({id:patientIdOf_(x.data),name:x.data.display_name,
    status:x.data.status,shelf:fixedShelf_(patientIdOf_(x.data))})).filter(x=>x.shelf&&can_(user,x.id));
  const allMedicines=grid_('MealMedicines').rows.map(x=>safeMedicine_(x.data));
  const medicines=allMedicines.filter(x=>x.shelf&&can_(user,x.patientId));
  const currentManifest=scheduleManifest_(allMedicines);
  // System-wide audit events (including account emails) are ADMIN-only.
  const activity=grid_('ActivityLog').rows.map(x=>x.data).filter(x=>
    user.role==='ADMIN'||(str_(x.patient_id)==='ALL'&&x.event_type==='EMERGENCY')||
    (fixedShelf_(str_(x.patient_id))&&can_(user,x.patient_id)))
    .slice(-60).reverse().map(x=>({patientId:x.patient_id,type:x.event_type,time:isoLocal_(x.occurred_at),result:x.result,details:str_(x.details).slice(0,240)}));
  const images=grid_('ImageIndex').rows.map(x=>x.data).filter(x=>x.patient_id&&can_(user,x.patient_id))
    .slice(-40).reverse().map(x=>({id:x.image_id,patientId:x.patient_id,time:isoLocal_(x.captured_at),filename:x.filename,available:x.available,source:x.transfer_status}));
  const devices=grid_('Devices').rows.map(x=>x.data).map(x=>{
    const fresh=deviceFresh_(x.last_seen);
    const boot=str_(x.current_boot_id),ackBoot=str_(x.schedule_ack_boot_id);
    const hash=str_(x.schedule_ack_hash),ackCount=Number(x.schedule_ack_count);
    const syncVerified=fresh&&str_(x.device_id)==='S3-001'&&
      boot.length>=8&&boot===ackBoot&&hash===currentManifest.scheduleHash&&
      Number.isInteger(ackCount)&&ackCount===currentManifest.scheduleCount&&
      !isNaN(parseDateTime_(x.schedule_ack_at).getTime());
    return {id:x.device_id,type:x.device_type,lastSeen:x.last_seen,
      online:fresh?x.online_status:'UNKNOWN',lock:fresh?x.lock_status:'UNKNOWN',
      scheduleSync:syncVerified?'VERIFIED':'NOT_VERIFIED',
      scheduleAckAt:syncVerified?isoLocal_(x.schedule_ack_at):''};
  });
  const users=user.role==='ADMIN'?grid_('Users').rows.map(x=>({id:x.data.user_id,email:x.data.email,name:x.data.display_name,
    role:x.data.role,patients:x.data.patient_id,status:x.data.status,lineConfigured:Boolean(x.data.line_user_id)})):[];
  return {user:publicUser_(user),patients,medicines,activity,images,devices,users,serverTime:tzNow_(),
    capabilities:{lineAdmin:user.role==='ADMIN',demoAdmin:user.role==='ADMIN',systemReadiness:user.role==='ADMIN'},backendVersion:'2026-11-03-readiness-1',
    note:'สถานะการกดยืนยันไม่ใช่หลักฐานว่ากลืนยาแล้ว และสถานะอุปกรณ์ต้องมาจากข้อมูลใหม่เท่านั้น'};
}
function parseDateTime_(value) {
  const s=str_(value).replace(' ','T');
  const normalized=/(Z|[+-]\d{2}:\d{2})$/i.test(s)?s:s+'+07:00';
  return new Date(normalized);
}
function deviceFresh_(value) {
  const d=parseDateTime_(value);
  return !isNaN(d.getTime())&&Date.now()-d.getTime()<3*60000&&Date.now()>=d.getTime();
}
function days_(s) {
  const value=upper_(s).replace(/\s/g,'');
  if(!value||value==='ALL'||value==='EVERYDAY')return 'MON,TUE,WED,THU,FRI,SAT,SUN';
  const set=new Set(value.split(',').filter(Boolean));
  const valid=['MON','TUE','WED','THU','FRI','SAT','SUN'];
  assert_([...set].every(x=>valid.includes(x))&&set.size>0,'รูปแบบวันแจ้งเตือนไม่ถูกต้อง ใช้ MON,TUE,...,SUN');
  return valid.filter(x=>set.has(x)).join(',');
}
function mealShelf_(n) { return n<=2?'morning':n<=4?'midday':n<=6?'evening':'bedtime'; }
/**
 * Shared definition of a REAL medicine schedule, for the S3 pull response,
 * LINE due-time sender and read-only editor diagnostic. Never turn a
 * TEST/DEMO/PRN row into a scheduled LED or send it as a real LINE reminder.
 * Do not allow a malformed row to break an otherwise valid device snapshot.
 */
function schedulableMedicine_(m) {
  if(!m || !m.active || m.demo || upper_(m.kind)==='PRN' || !str_(m.id))return false;
  if(!fixedShelf_(m.patientId) || fixedShelf_(m.patientId)!==m.shelf)return false;
  if(!Number.isInteger(m.mealType) || m.mealType<1 || m.mealType>7)return false;
  if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(m.time))return false;
  try { days_(m.days);return true; } catch(_) { return false; }
}
// 4 LEDs per shelf; meal types 1-2 morning, 3-4 midday,
// 5-6 evening, 7 bedtime. Shelf 4 has NO dedicated LEDs.
function mealLedSlot_(mealType) {
  if(!Number.isInteger(mealType)||mealType<1||mealType>7)return 0;
  return mealType<=2?1:mealType<=4?2:mealType<=6?3:4;
}
function deviceScheduleSnapshot_(rows) {
  return rows.filter(schedulableMedicine_).map(m=>{
    const ledSlot=mealLedSlot_(m.mealType);
    return {id:m.id,patientId:m.patientId,shelf:m.shelf,mealType:m.mealType,
      time:m.time,days:days_(m.days),
      // Optional metadata for new S3 firmware; existing fields unchanged.
      ledSlot,ledIndex:(m.shelf-1)*4+ledSlot-1};
  });
}
/**
 * A canonical digest independent of Sheet row order. It is not a secret or
 * authorization credential; deviceKey remains mandatory for device calls.
 * An empty list has a real digest, so a cleared table can be acknowledged.
 */
function scheduleManifest_(rows){
  const schedules=deviceScheduleSnapshot_(rows);
  const canonical=schedules.slice().sort((a,b)=>a.id.localeCompare(b.id));
  return {schedules,scheduleHash:sha_(JSON.stringify(canonical)),scheduleCount:schedules.length};
}
function ensureDeviceAckColumns_(g){
  const names=['current_boot_id','schedule_ack_boot_id','schedule_ack_hash',
    'schedule_ack_count','schedule_ack_at'];
  for(const name of names){
    if(!g.keys.includes(name)){
      const col=g.keys.length+1;
      g.sheet.getRange(T4M.cols.Devices,col).setValue(name);
      g.keys.push(name);
    }
  }
  return g;
}
function writeRow_(g,rowIndex,data) {
  const current=rowIndex?g.sheet.getRange(rowIndex,1,1,g.keys.length).getValues()[0]:Array(g.keys.length).fill('');
  g.keys.forEach((key,i)=>{if(Object.prototype.hasOwnProperty.call(data,key))current[i]=data[key];});
  if(rowIndex) g.sheet.getRange(rowIndex,1,1,g.keys.length).setValues([current]);
  else g.sheet.appendRow(current);
}
function logActivity_(patientId,userId,kind,details,result,sourceDeviceId,stableEventId,occurredAt) {
  // Return one audit-event ID so device intake rows can reference the same
  // event. Optional stableEventId is generated server-side from a device
  // event key after validating the authenticated device request.
  const eventId=stableEventId||Utilities.getUuid();
  const g=grid_('ActivityLog');
  if(stableEventId&&g.rows.some(r=>str_(r.data.event_id)===stableEventId))return eventId;
  writeRow_(g,null,{event_id:eventId,
    device_id:sourceDeviceId||'WEBSITE',patient_id:patientId||'ALL',
    user_id:userId,event_type:kind,result:result||'SUCCESS',
    details:String(details).slice(0,400),occurred_at:occurredAt||tzNow_()});
  return eventId;
}
function scheduleDaysIntersect_(first,second) {
  try {
    const a=new Set(days_(first).split(','));
    return days_(second).split(',').some(day=>a.has(day));
  }catch(_){return false;}
}
function saveMedicine(token,input) {
  const u=session_(token);
  assert_(input&&typeof input==='object','ไม่มีข้อมูลยา');
  const p=upper_(input.patientId),name=str_(input.name),n=Number(input.mealType),time=str_(input.time);
  assert_(fixedShelf_(p),'เลือก P001–P003 เท่านั้น (ชั้น 4 ไม่ใช่ยาประจำบุคคล)');
  assert_(can_(u,p),'ไม่มีสิทธิ์จัดการยาของผู้สูงอายุนี้');
  assert_(name.length>=2&&name.length<=120,'ชื่อยาต้องยาว 2–120 ตัวอักษร');
  assert_(Number.isInteger(n)&&n>=1&&n<=7,'เลือกมื้อยา 1–7');
  assert_(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time),'เวลาไม่ถูกต้อง (HH:mm)');
  const days=days_(input.days),id=str_(input.id);
  // Validate and write while holding the same script lock; two simultaneous
  // caregivers cannot create overlapping scheduled reminders by racing.
  const lock=LockService.getScriptLock();lock.waitLock(12000);
  try {
    const g=grid_('MealMedicines');
    const found=id?g.rows.find(r=>str_(r.data.record_id)===id):null;
    assert_(!id||found,'ไม่พบรายการยาที่ต้องการแก้ไข');
    if(found)assert_(can_(u,patientIdOf_(found.data)),
      'ไม่มีสิทธิ์แก้ไขรายการยาของผู้สูงอายุนี้');
    if(input.active!==false){
      const duplicate=g.rows.map(r=>safeMedicine_(r.data)).some(m=>
        m.active&&m.id!==id&&m.patientId===p&&
        m.name.trim().toLocaleLowerCase()===name.toLocaleLowerCase()&&
        m.mealType===n&&m.time===time&&scheduleDaysIntersect_(m.days,days));
      assert_(!duplicate,'พบรายการยาชื่อเดียวกัน ผู้สูงอายุ มื้อ เวลา และวันแจ้งเตือนที่ทับซ้อน กรุณาแก้ไขรายการเดิม');
    }
    const pName=grid_('Patients').rows.find(x=>patientIdOf_(x.data)===p)?.data.display_name||p;
    const val={record_id:id||Utilities.getUuid(),patient_id:p,patient:pName,name,
      kind:'scheduled',meal_type:String(n),shelf:mealShelf_(n),
      box_number:String(fixedShelf_(p)).padStart(2,'0'),
      reminder_time:time,instruction:str_(input.instruction).slice(0,500),
      is_active:input.active===false?'FALSE':'TRUE',
      reminder_days:days,updated_at:stamp_(),source:'WEB_APPS_SCRIPT'};
    if(!found){val.created_at=stamp_();val.stock_status='unchecked';}
    writeRow_(g,found?.index||null,val);
    logActivity_(p,u.id,found?'MEDICINE_UPDATED':'MEDICINE_CREATED',val.record_id);
    return {ok:true,id:val.record_id};
  }finally{lock.releaseLock();}
}
function disableMedicine(token,id) {
  const u=session_(token);const g=grid_('MealMedicines'),r=g.rows.find(x=>x.data.record_id===id);
  assert_(r,'ไม่พบรายการยา');
  assert_(can_(u,patientIdOf_(r.data)),'ไม่มีสิทธิ์ปิดใช้งานยาของผู้สูงอายุนี้');const lock=LockService.getScriptLock();lock.waitLock(12000);
  try{writeRow_(g,r.index,{is_active:'FALSE',updated_at:stamp_()});logActivity_(r.data.patient_id,u.id,'MEDICINE_DISABLED',id);}finally{lock.releaseLock();}
  return {ok:true};
}
function saveUser(token,input) {
  const u=session_(token);needAdmin_(u);
  const email=email_(input.email),role=upper_(input.role),p=upper_(input.patientIds).replace(/\s/g,'');
  const status=upper_(input.status||'ACTIVE');
  assert_(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),'อีเมลไม่ถูกต้อง');
  assert_(role==='ADMIN'||role==='CAREGIVER','บทบาทไม่ถูกต้อง');
  assert_(['ACTIVE','INACTIVE','DISABLED'].includes(status),'สถานะบัญชีไม่ถูกต้อง');
  assert_(role==='ADMIN'||(p.length>0&&p.split(',').every(x=>fixedShelf_(x))),
    'ระบุ P001,P002,P003 เท่านั้น');
  const g=grid_('Users'),found=g.rows.find(r=>email_(r.data.email)===email);
  if(found&&email===u.email&&(role!=='ADMIN'||status!=='ACTIVE'))
    throw new Error('ไม่สามารถลดสิทธิ์หรือปิดบัญชีแอดมินของตัวเอง');
  const next={user_id:found?.data.user_id||'U'+Utilities.getUuid().slice(0,8).toUpperCase(),
    email,display_name:str_(input.name).slice(0,100)||email,role,patient_id:role==='ADMIN'?'ALL':p,
    status:status==='ACTIVE'?'ACTIVE':'INACTIVE',updated_at:stamp_()};
  if(!found){next.created_at=stamp_();next.notification_enabled='FALSE';}
  const lock=LockService.getScriptLock();lock.waitLock(12000);
  try{writeRow_(g,found?.index||null,next);logActivity_('ALL',u.id,'USER_SAVED',email);}finally{lock.releaseLock();}
  return {ok:true};
}
/**
 * ADMIN-only LINE readiness: returns aggregate flags and masked recipient
 * configuration. The provider token and full LINE User IDs are never returned.
 * This call is read-only and cannot send messages or create triggers.
 */
function getLineReadiness(token) {
  const u=session_(token);needAdmin_(u);
  const summary=inspectLineReminderReadiness_();
  const recipients=grid_('Users').rows.map(r=>({
    email:email_(r.data.email),
    role:upper_(r.data.role),
    status:upper_(r.data.status),
    patients:str_(r.data.patient_id),
    lineConfigured:Boolean(str_(r.data.line_user_id)),
    notificationEnabled:active_(r.data.notification_enabled)
  })).filter(r=>r.email);
  return {...summary,recipients};
}
/**
 * Update a single existing recipient; never expose or overwrite the LINE ID
 * unless ADMIN explicitly provides a new ID or requests clearing it.
 * This does not enable global scheduled LINE reminders.
 */
function saveLineRecipient(token,input) {
  const admin=session_(token);needAdmin_(admin);
  assert_(input && typeof input==='object','ไม่มีข้อมูลผู้รับ LINE');
  const target=email_(input.email),mode=upper_(input.enabled||'KEEP');
  const newId=str_(input.lineUserId),clearId=input.clearLineId===true;
  assert_(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target),'อีเมลผู้รับไม่ถูกต้อง');
  assert_(['KEEP','TRUE','FALSE'].includes(mode),'รูปแบบเปิด/ปิด LINE ไม่ถูกต้อง');
  assert_(!newId||/^U[0-9a-fA-F]{32}$/.test(newId),'LINE User ID ต้องเป็น U ตามด้วยเลขฐานสิบหก 32 หลัก');
  assert_(!(newId&&clearId),'ห้ามใส่ LINE User ID ใหม่พร้อมคำสั่งลบ');
  assert_(newId||clearId||mode!=='KEEP','ไม่ได้เลือกเปลี่ยนค่าใด ๆ');
  const lock=LockService.getScriptLock();lock.waitLock(12000);
  try {
    const g=grid_('Users'),found=g.rows.find(r=>email_(r.data.email)===target);
    assert_(found,'ไม่พบบัญชีผู้รับ LINE ใน Users');
    const role=upper_(found.data.role);
    assert_(['ADMIN','CAREGIVER','USER'].includes(role),'บทบาทบัญชีไม่รองรับ LINE');
    const finalId=clearId?'':newId||str_(found.data.line_user_id);
    const finalEnabled=mode==='KEEP'?active_(found.data.notification_enabled):mode==='TRUE';
    assert_(!finalEnabled||Boolean(finalId),'ต้องตั้ง LINE User ID ก่อนเปิดรับแจ้งเตือน');
    assert_(!finalEnabled||upper_(found.data.status)==='ACTIVE','เปิดแจ้งเตือนได้เฉพาะบัญชี ACTIVE');
    if(finalEnabled&&role!=='ADMIN')
      assert_(str_(found.data.patient_id).toUpperCase().split(/[,;\s]+/).some(p=>Boolean(fixedShelf_(p))),
        'CAREGIVER ต้องมีสิทธิ์ผู้สูงอายุจึงเปิดรับแจ้งเตือนได้');
    writeRow_(g,found.index,{
      line_user_id:finalId,notification_enabled:finalEnabled?'TRUE':'FALSE',
      updated_at:stamp_()
    });
    logActivity_('ALL',admin.id,'LINE_RECIPIENT_UPDATED',
      target+'; notifications '+(finalEnabled?'ON':'OFF'));
    return {ok:true,email:target,lineConfigured:Boolean(finalId),
      notificationEnabled:finalEnabled};
  } finally {lock.releaseLock();}
}
/**
 * ADMIN-only, read-only go-live checklist: no LINE sends, device actions,
 * Drive access, NVS changes or Sheet writes. It observes the same server-side
 * eligibility and boot-scoped sync status as the live website.
 */
function getSystemReadiness(token) {
  const user=session_(token);needAdmin_(user);
  const snapshot=bootstrap(token);
  const meds=snapshot.medicines||[];
  const eligible=meds.filter(schedulableMedicine_);
  const excludedDemo=meds.filter(m=>m.active&&m.demo).length;
  const devices=snapshot.devices||[];
  const s3=devices.find(d=>str_(d.id)==='S3-001')||null;
  const cam=devices.find(d=>str_(d.id)==='CAM-001')||null;
  const line=inspectLineReminderReadiness_();
  const blockedRecipients=(line.dueCandidates||[])
    .filter(x=>Number(x.recipientCount)===0).length;
  const imageRows=grid_('ImageIndex').rows.map(r=>r.data);
  const imageReady=imageRows.filter(x=>active_(x.available)&&
    Boolean(str_(x.drive_file_id))).length;
  const retentionEnabled=upper_(props_().getProperty('IMAGE_RETENTION_ENABLED'))==='TRUE';
  const cleanupJobs=ScriptApp.getProjectTriggers()
    .filter(t=>t.getHandlerFunction()==='monthlyImageCleanup_').length;
  const checklist=[
    {id:'realSchedules',passed:eligible.length>0,
      detail:eligible.length+' รายการยาจริงที่เข้าเงื่อนไข (ไม่นับ TEST/DEMO/PRN)'},
    {id:'s3Online',passed:!!s3&&upper_(s3.online)==='ONLINE',
      detail:s3?'รับ Heartbeat ล่าสุด: '+str_(s3.lastSeen):'ไม่พบ S3-001'},
    {id:'scheduleApplied',passed:!!s3&&s3.scheduleSync==='VERIFIED',
      detail:s3&&s3.scheduleSync==='VERIFIED'?
        'ESP32-S3 ยืนยันตารางปัจจุบันแล้ว':'ยังไม่มีหลักฐานว่า S3 นำตารางล่าสุดไปใช้'},
    {id:'lineToken',passed:!!line.tokenConfigured,
      detail:'LINE Channel Access Token: '+(line.tokenConfigured?'ตั้งค่าแล้ว':'ยังไม่ตั้งค่า')},
    {id:'lineTrigger',passed:Number(line.triggerCount)>0,
      detail:'Trigger แจ้งเตือนตามเวลา: '+Number(line.triggerCount)+' รายการ'},
    {id:'lineEnabled',passed:!!line.enabled,
      detail:'เปิดแจ้งเตือนรอบยาจริง: '+(line.enabled?'ใช่':'ยังไม่เปิด')},
    {id:'lineRecipients',passed:eligible.length>0&&blockedRecipients===0&&
      Number(line.uniqueLineDestinations)>0,
      detail:'จุดหมาย LINE: '+Number(line.uniqueLineDestinations)+
        ', ตารางยาที่ไม่มีผู้รับ: '+blockedRecipients},
    {id:'driveFolder',passed:Boolean(props_().getProperty('IMAGE_FOLDER_ID')),
      detail:'กำหนดโฟลเดอร์ภาพ Drive: '+
        (Boolean(props_().getProperty('IMAGE_FOLDER_ID'))?'แล้ว':'ยังไม่ตั้งค่า')},
    {id:'cameraOnline',passed:!!cam&&upper_(cam.online)==='ONLINE',
      detail:cam?'รับ Heartbeat กล้องล่าสุด: '+str_(cam.lastSeen):'ไม่พบ CAM-001'},
    {id:'imageEvidence',passed:imageReady>0,
      detail:'ดัชนีภาพที่อ้างถึงไฟล์ Drive: '+imageReady+' รายการ (ยังไม่ได้เปิดตรวจภาพ)'},
    {id:'imageRetention',passed:retentionEnabled,
      detail:'เปิดนโยบายลบภาพเกิน 30 วัน: '+(retentionEnabled?'แล้ว':'ยังไม่เปิด')},
    {id:'imageCleanupTrigger',passed:cleanupJobs>0,
      detail:'Trigger ลบภาพหมดอายุ: '+cleanupJobs+' รายการ'}
  ];
  return {checkedAt:tzNow_(),backendVersion:snapshot.backendVersion,
    schedules:{eligibleCount:eligible.length,demoExcludedCount:excludedDemo},
    devices:{s3:{online:!!s3&&upper_(s3.online)==='ONLINE',
      syncVerified:!!s3&&s3.scheduleSync==='VERIFIED',
      lastSeen:s3?str_(s3.lastSeen):''},
      camera:{online:!!cam&&upper_(cam.online)==='ONLINE',
        lastSeen:cam?str_(cam.lastSeen):''}},
    line:{enabled:!!line.enabled,triggerCount:Number(line.triggerCount)||0,
      tokenConfigured:!!line.tokenConfigured,
      destinations:Number(line.uniqueLineDestinations)||0,
      uncoveredSchedules:blockedRecipients},
    images:{folderConfigured:Boolean(props_().getProperty('IMAGE_FOLDER_ID')),
      storedInDriveCount:imageReady,retentionEnabled,
      cleanupTriggerCount:cleanupJobs},
    checklist,readOnly:true,
    warning:'สถานะนี้ใช้ข้อมูลหลังบ้านและ Heartbeat ไม่ใช่ผลทดสอบ LED/เสียง/กลอน/กล้องจริง'};
}
function readImage(token,id) {
  const u=session_(token),g=grid_('ImageIndex'),r=g.rows.find(x=>str_(x.data.image_id)===str_(id));
  assert_(r&&can_(u,r.data.patient_id),'ไม่มีสิทธิ์เข้าถึงภาพ');
  // Retention and revoked evidence must stay unavailable even if the Drive
  // file has not finished moving to Trash.
  assert_(active_(r.data.available),'ภาพไม่พร้อมใช้งานหรือหมดอายุ');
  const fileId=str_(r.data.drive_file_id);
  assert_(fileId,'ภาพเก่าอยู่บน SD Card หรือยังไม่ได้อัปโหลดไป Drive');
  const blob=DriveApp.getFileById(fileId).getBlob();
  assert_(DriveApp.getFileById(fileId).getSize()<1250000,'ภาพใหญ่เกินกำหนด โปรดบีบอัดภาพ');
  assert_(blob.getContentType().startsWith('image/'),'ไฟล์ไม่ใช่ภาพ');
  return 'data:'+blob.getContentType()+';base64,'+Utilities.base64Encode(blob.getBytes());
}
function lineTo_(lineId,text) {
  const key=props_().getProperty('LINE_CHANNEL_ACCESS_TOKEN');
  assert_(key,'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN ใน Script Properties');
  const r=UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push',{
    method:'post',contentType:'application/json',headers:{Authorization:'Bearer '+key},
    payload:JSON.stringify({to:lineId,messages:[{type:'text',text:text.slice(0,1000)}]}),muteHttpExceptions:true});
  assert_(r.getResponseCode()===200,'LINE ส่งไม่สำเร็จ (HTTP '+r.getResponseCode()+')');return true;
}
function testLine(token) {
  const u=session_(token);needAdmin_(u);assert_(u.lineId,'บัญชีแอดมินยังไม่ได้เชื่อม LINE User ID');
  lineTo_(u.lineId,'Time4Med: ทดสอบการเชื่อมต่อ LINE จาก Google Apps Script สำเร็จ\n\nเปิดเว็บไซต์ Time4Med:\n'+time4medWebsiteUrl_());
  logActivity_('ALL',u.id,'LINE_TEST','ทดสอบการส่ง LINE');return {ok:true};
}
/**
 * One LINE destination may be registered to more than one Users row.
 * For each medicine due event notify that destination only once, after
 * checking the recipient's patient permissions. Never expose LINE IDs.
 */
function uniqueLineRecipients_(users) {
  const seen=new Set();
  return users.filter(u=>{
    if(!u.lineId||seen.has(u.lineId))return false;
    seen.add(u.lineId);
    return true;
  });
}
/**
 * Read-only editor diagnostic. Does not send LINE, create triggers, mutate
 * medicine records, or write NotificationLog.
 */
/**
 * Run this function manually from the Apps Script editor (Time4Med owner).
 * Never expose the reminder candidates through the public Web App.
 * In "execute as me" web apps getActiveUser().getEmail() is generally blank.
 */
function inspectLineReminderReadiness() {
  const caller=String(Session.getActiveUser().getEmail()||'').toLowerCase();
  if(caller!=='time4med.project@gmail.com')
    throw new Error('Only the Time4Med owner may run this diagnostic from the editor.');
  return inspectLineReminderReadiness_();
}
function inspectLineReminderReadiness_() {
  const medicines=grid_('MealMedicines').rows.map(x=>safeMedicine_(x.data));
  const allUsers=grid_('Users').rows.map(x=>userForEmail_(x.data.email)).filter(Boolean);
  const lineUsers=allUsers.filter(u=>u.lineEnabled&&u.lineId);
  const active=medicines.filter(m=>m.active);
  const schedulable=active.filter(schedulableMedicine_);
  const jobs=ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='scheduledLineReminders_');
  const candidates=schedulable.map(m=>({
    patientId:m.patientId,mealType:m.mealType,time:m.time,days:m.days,
    recipientCount:uniqueLineRecipients_(lineUsers.filter(u=>can_(u,m.patientId))).length
  }));
  const summary={
    enabled:upper_(props_().getProperty('LINE_REMINDERS_ENABLED'))==='TRUE',
    triggerCount:jobs.length,
    tokenConfigured:Boolean(props_().getProperty('LINE_CHANNEL_ACCESS_TOKEN')),
    medicineActiveCount:active.length,
    medicineExcludedDemoCount:active.filter(m=>m.demo).length,
    medicineEligibleCount:schedulable.length,
    lineEnabledUserRows:lineUsers.length,
    uniqueLineDestinations:uniqueLineRecipients_(lineUsers).length,
    dueCandidates:candidates
  };
  Logger.log(JSON.stringify(summary));
  return summary;
}
/**
 * Reserved, side-effect-free Q8H calculator for a future device protocol.
 * This is deliberately NOT connected to saveMedicine, pullSchedule or LINE:
 * they must not falsely advertise relative scheduling until S3 reports an
 * explicit medicineId for the first confirmation, and the protocol is tested.
 * The anchor never moves when subsequent confirmations are received.
 */
function q8hPlan_(firstConfirmedAt,referenceTime) {
  const first=parseDateTime_(firstConfirmedAt),at=referenceTime==null?
    new Date():referenceTime instanceof Date?referenceTime:parseDateTime_(referenceTime);
  if(isNaN(first.getTime())||isNaN(at.getTime()))return {ready:false,reason:'INVALID_Q8H_CLOCK'};
  const intervalMs=8*60*60*1000,elapsed=at.getTime()-first.getTime();
  const step=Math.max(1,Math.floor(elapsed/intervalMs)+1);
  const due=new Date(first.getTime()+step*intervalMs);
  return {ready:true,intervalHours:8,stepIndex:step,
    nextDueAt:Utilities.formatDate(due,T4M.tz,'yyyy-MM-dd HH:mm:ss')};
}
function q8hDueInGrace_(firstConfirmedAt,referenceTime,graceMinutes) {
  const first=parseDateTime_(firstConfirmedAt),at=referenceTime instanceof Date?
    referenceTime:parseDateTime_(referenceTime);
  const grace=graceMinutes==null?4:Number(graceMinutes);
  if(isNaN(first.getTime())||isNaN(at.getTime())||
     !Number.isInteger(grace)||grace<0||grace>5)return null;
  const intervalMs=8*60*60*1000,elapsed=at.getTime()-first.getTime();
  if(elapsed<intervalMs)return null; // Confirmation itself is not a due reminder.
  const step=Math.floor(elapsed/intervalMs);
  const dueMs=first.getTime()+step*intervalMs;
  const elapsedMinutes=Math.floor(at.getTime()/60000)-Math.floor(dueMs/60000);
  if(at.getTime()<dueMs||elapsedMinutes>grace)return null;
  return {stepIndex:step,dueAt:Utilities.formatDate(new Date(dueMs),T4M.tz,'yyyy-MM-dd HH:mm:ss')};
}
function notificationLog_(key,p,recipient,type,status,error) {
  const g=grid_('NotificationLog');const row=g.sheet.getLastRow()+1;
  writeRow_(g,null,{notification_id:key,event_id:key,patient_id:p,recipient_user_id:recipient,
    channel:'LINE',message_type:type,sent_at:tzNow_(),delivery_status:status,error_message:error||''});
  return row;
}
function weekdayNow_() {return ['SUN','MON','TUE','WED','THU','FRI','SAT'][Number(Utilities.formatDate(new Date(),T4M.tz,'u'))%7]||'MON';}
function validDaysForSchedule_(value,day) {
  try {return days_(value).split(',').includes(day);}
  catch(err){console.error('Invalid reminder_days',String(err));return false;}
}
/**
 * Apps Script time-driven triggers are approximate, not exact-minute timers.
 * A bounded 4-minute grace window prevents missed LINE reminders when the
 * trigger starts slightly late. The dated notification ID still guarantees
 * one attempt per medicine and destination for that scheduled calendar date.
 * The date/day must be evaluated at the DUE minute, not at the trigger time
 * (important for reminders at 23:59 delayed past midnight).
 */
function recentLineDueSlots_(at,graceMinutes) {
  const grace=graceMinutes===undefined?4:Number(graceMinutes);
  assert_(Number.isInteger(grace)&&grace>=0&&grace<=5,'INVALID_LINE_GRACE_WINDOW');
  const time=at instanceof Date?at:new Date(at);
  assert_(!isNaN(time.getTime()),'INVALID_LINE_CLOCK');
  const rounded=Math.floor(time.getTime()/60000)*60000;
  const weekdays=['MON','TUE','WED','THU','FRI','SAT','SUN'];
  return Array.from({length:grace+1},(_,offset)=>{
    const due=new Date(rounded-offset*60000);
    const u=Number(Utilities.formatDate(due,T4M.tz,'u'));
    return {date:Utilities.formatDate(due,T4M.tz,'yyyy-MM-dd'),
      time:Utilities.formatDate(due,T4M.tz,'HH:mm'),day:weekdays[u-1]||'',
      delayMinutes:offset};
  });
}
function scheduledLineReminders_() {
  // Fail closed: enabling a trigger alone must not start sending medication reminders.
  if(upper_(props_().getProperty('LINE_REMINDERS_ENABLED'))!=='TRUE')return;
  const lock=LockService.getScriptLock();if(!lock.tryLock(500))return;
  try{
    const slots=recentLineDueSlots_(new Date(),4);
    const items=grid_('MealMedicines').rows.map(x=>safeMedicine_(x.data))
      .filter(schedulableMedicine_)
      .map(m=>({m,slot:slots.find(s=>s.time===m.time&&
        validDaysForSchedule_(m.days,s.day))}))
      .filter(x=>Boolean(x.slot));
    if(!items.length)return;
    const users=grid_('Users').rows.map(x=>userForEmail_(x.data.email))
      .filter(x=>x&&x.lineEnabled&&x.lineId);
    const seen=new Set(grid_('NotificationLog').rows.map(x=>str_(x.data.notification_id)));
    items.forEach(({m,slot})=>
      uniqueLineRecipients_(users.filter(u=>can_(u,m.patientId))).forEach(u=>{
        // Keep the original date-specific key format for compatibility with
        // already logged reminders, including reminders crossing midnight.
        const key='T4M-'+slot.date+'-'+sha_(m.id+':'+u.id).slice(0,14);
        if(seen.has(key))return;
        const logRow=notificationLog_(key,m.patientId,u.id,'MEDICINE_DUE','ATTEMPTED');
        seen.add(key);
        try{
          lineTo_(u.lineId,'Time4Med แจ้งเตือน '+m.patientId+' ชั้น '+m.shelf+
            '\n'+m.meal+' เวลา '+m.time+'\nยา: '+m.name+
            '\nกรุณาตรวจสอบการรับยาตามคำแนะนำ\n\nเปิดเว็บไซต์ Time4Med:\n'+time4medWebsiteUrl_());
          writeRow_(grid_('NotificationLog'),logRow,{
            delivery_status:'SENT',error_message:''});
        }catch(err){
          writeRow_(grid_('NotificationLog'),logRow,{
            delivery_status:'FAILED',error_message:String(err).slice(0,200)});
          logActivity_(m.patientId,'SYSTEM','LINE_SEND_ERROR',String(err),'ERROR');
        }
      }));
  }finally{lock.releaseLock();}
}
function setupTriggersFromEditor_() {
  // Run manually as project owner once; not exposed via website.
  ScriptApp.getProjectTriggers().forEach(t=>{
    if(['scheduledLineReminders_','monthlyImageCleanup_'].includes(t.getHandlerFunction()))ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('scheduledLineReminders_').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('monthlyImageCleanup_').timeBased().everyDays(1).atHour(3).create();
}
function monthlyImageCleanup_() {
  // Require an explicit go-live decision before deleting Drive evidence.
  if(upper_(props_().getProperty('IMAGE_RETENTION_ENABLED'))!=='TRUE') return;
  const g=grid_('ImageIndex'),cutoff=Date.now()-30*86400000;
  g.rows.forEach(r=>{const d=r.data,date=parseDateTime_(d.captured_at);
    if(!isNaN(date.getTime())&&date.getTime()<cutoff&&str_(d.drive_file_id)&&active_(d.available)){
      try{DriveApp.getFileById(str_(d.drive_file_id)).setTrashed(true);
        writeRow_(g,r.index,{available:'FALSE',transfer_status:'EXPIRED_30D'});}catch(error){console.error('Image cleanup',r.index,error);}
    }
  });
}

/**
 * Admin-only, one-click, real-hardware demonstration.
 * CacheService is temporary memory: NO writes to Sheets, ActivityLog,
 * IntakeLog, ImageIndex, NotificationLog, Drive or medication schedules.
 * ESP32-S3 must poll demoPoll and report demoEvent using DEVICE_API_KEY.
 * Sending START_DEMO NEVER unlocks the door remotely.
 */
const DEMO_KEY_='time4med:demo:active';
const DEMO_PHASES_=Object.freeze([
  'RECEIVED','REMINDER_STARTED','VOICE_DONE','LOCK_OPENED',
  'DOOR_OPENED','DOOR_CLOSED','CONFIRMED','PHOTO_CAPTURED','COMPLETE'
]);
function demoCache_(){return CacheService.getScriptCache();}
function readDemo_(){
  const json=demoCache_().get(DEMO_KEY_);
  if(!json)return null;
  const state=JSON.parse(json);
  if(['WAITING','RUNNING'].includes(state.status) && Date.now()>state.expiresAt){
    state.status='TIMED_OUT';state.note='หมดเวลารออุปกรณ์ 5 นาที กรุณาเริ่มใหม่';
    saveDemo_(state);
  }
  return state;
}
function saveDemo_(state){demoCache_().put(DEMO_KEY_,JSON.stringify(state),600);}
function demoPublic_(state){
  if(!state)return {status:'IDLE'};
  return {id:state.id,status:state.status,patientId:state.patientId,
    shelf:state.shelf,mealType:state.mealType,startedAt:state.startedAt,
    expiresAt:state.expiresAt,steps:state.steps||[],note:state.note||'',
    photoAvailable:!!demoCache_().get('time4med:demo:photo:'+state.id),
    lineStatus:state.lineStatus||'SKIPPED'};
}
function startDemo(token,opts){
  const admin=session_(token);needAdmin_(admin);
  const x=opts||{},patientId=upper_(x.patientId||'P001'),mealType=Number(x.mealType||2);
  assert_(fixedShelf_(patientId),'การสาธิตรองรับ P001–P003 เท่านั้น');
  assert_(Number.isInteger(mealType)&&mealType>=1&&mealType<=7,'มื้อยาไม่ถูกต้อง');
  const lock=LockService.getScriptLock();lock.waitLock(5000);
  try{
    const existing=readDemo_();
    assert_(!existing||!['WAITING','RUNNING'].includes(existing.status),
      'มีการทดสอบกำลังทำงานอยู่ โปรดหยุดหรือรอให้สิ้นสุดก่อน');
    const now=Date.now();
    // LINE demo is optional, explicit opt-in and never sends a scheduled reminder.
    const sendLine=x.sendLine===true;
    const state={id:Utilities.getUuid(),status:'WAITING',
      patientId,shelf:fixedShelf_(patientId),mealType,
      startedAt:Utilities.formatDate(new Date(),T4M.tz,'yyyy-MM-dd HH:mm:ss'),
      expiresAt:now+300000,steps:[],note:'รอ ESP32-S3 เชื่อมต่อเพื่อเริ่มสาธิต',
      lineStatus:sendLine?'PENDING':'SKIPPED',
      lineRecipient:sendLine?str_(admin.lineId):''};
    if(sendLine&&!state.lineRecipient)state.lineStatus='UNAVAILABLE';
    saveDemo_(state);
    return demoPublic_(state);
  }finally{lock.releaseLock();}
}
function getDemoStatus(token){
  needAdmin_(session_(token));
  return demoPublic_(readDemo_());
}
function cancelDemo(token){
  needAdmin_(session_(token));
  const lock=LockService.getScriptLock();lock.waitLock(5000);
  try{
    const state=readDemo_();
    if(!state)return {status:'IDLE'};
    if(['WAITING','RUNNING'].includes(state.status)){
      state.status='STOPPED';state.note='แอดมินสั่งหยุดการทดสอบ';
      saveDemo_(state);
    }
    return demoPublic_(state);
  }finally{lock.releaseLock();}
}
function getDemoPreview(token,id){
  needAdmin_(session_(token));
  const state=readDemo_();
  assert_(state&&state.id===str_(id),'ไม่พบการสาธิตที่ร้องขอ');
  const base64=demoCache_().get('time4med:demo:photo:'+state.id);
  assert_(base64,'ยังไม่มีรูปสาธิตในหน่วยความจำชั่วคราว');
  return 'data:image/jpeg;base64,'+base64;
}
function demoDevicePoll_(p){
  const deviceId=str_(p.deviceId);
  assert_(deviceId.length>0 && deviceId===str_(props_().getProperty('DEMO_DEVICE_ID')||'S3-001'),
    'DEMO_DEVICE_NOT_AUTHORIZED');
  const state=readDemo_();
  if(!state)return {ok:true,command:'NONE'};
  if(['STOPPED','TIMED_OUT'].includes(state.status))
    return {ok:true,command:'STOP_DEMO',demoId:state.id};
  if(['WAITING','RUNNING'].includes(state.status)){
    // Idempotent: firmware MUST ignore a repeated START_DEMO for the same demoId.
    return {ok:true,command:'START_DEMO',demoId:state.id,
      demoOnly:true,patientId:state.patientId,shelf:state.shelf,
      mealType:state.mealType,expiresAt:state.expiresAt};
  }
  return {ok:true,command:'NONE'};
}
function demoDeviceEvent_(p){
  const deviceId=str_(p.deviceId);
  assert_(deviceId===str_(props_().getProperty('DEMO_DEVICE_ID')||'S3-001'),
    'DEMO_DEVICE_NOT_AUTHORIZED');
  const id=str_(p.demoId),phase=upper_(p.phase);
  assert_(DEMO_PHASES_.includes(phase)||phase==='ERROR','INVALID_DEMO_PHASE');
  const lock=LockService.getScriptLock();lock.waitLock(5000);
  let recipient='';
  let result;
  try{
    const state=readDemo_();
    assert_(state&&state.id===id,'DEMO_NOT_FOUND');
    assert_(['WAITING','RUNNING'].includes(state.status),'DEMO_NOT_ACTIVE');
    if(phase==='ERROR'){
      state.status='FAILED';
      state.note='อุปกรณ์แจ้งข้อผิดพลาด: '+str_(p.note).slice(0,120);
    }else if(!state.steps.some(step=>step.phase===phase)){
      if(phase==='COMPLETE'){
        // Cannot mark complete without confirmed events from the real hardware.
        const needed=DEMO_PHASES_.filter(x=>x!=='COMPLETE');
        assert_(needed.every(x=>state.steps.some(step=>step.phase===x)),
          'DEMO_STEPS_INCOMPLETE');
        state.status='DONE';state.note='อุปกรณ์ส่งเหตุการณ์ครบทุกขั้นตอน';
      }else{state.status='RUNNING';state.note='รับสัญญาณจาก ESP32-S3: '+phase;}
      state.steps.push({phase,at:Utilities.formatDate(new Date(),T4M.tz,'HH:mm:ss')});
    }
    if(phase==='COMPLETE' && state.status==='DONE' && state.lineStatus==='PENDING'){
      state.lineStatus='SENDING';
      recipient=state.lineRecipient;
    }
    saveDemo_(state);
    result={ok:true,status:state.status,phase};
  }finally{lock.releaseLock();}
  if(recipient){
    // Intentionally NO NotificationLog/ActivityLog write for demo LINE.
    let delivery='SENT';
    try{lineTo_(recipient,'[Time4Med DEMO] สาธิตระบบเสร็จสิ้น: '+id+
      '\nผู้สูงอายุ '+str_(p.patientId||'')+' (โหมดทดสอบ ไม่มีการบันทึกประวัติการรับยา)');}
    catch(err){delivery='FAILED';}
    const lineLock=LockService.getScriptLock();lineLock.waitLock(5000);
    try{
      const latest=readDemo_();
      if(latest&&latest.id===id&&latest.lineStatus==='SENDING'){
        latest.lineStatus=delivery;saveDemo_(latest);
      }
    }finally{lineLock.releaseLock();}
  }
  return result;
}
function demoDevicePhoto_(p){
  assert_(str_(p.deviceId)===str_(props_().getProperty('DEMO_DEVICE_ID')||'S3-001'),
    'DEMO_DEVICE_NOT_AUTHORIZED');
  const state=readDemo_();
  assert_(state&&state.id===str_(p.demoId)&&['WAITING','RUNNING'].includes(state.status),
    'DEMO_NOT_ACTIVE');
  const jpeg=str_(p.jpegBase64);
  assert_(jpeg.length>100 && jpeg.length<=60000 && /^[A-Za-z0-9+/]+={0,2}$/.test(jpeg),
    'DEMO_PHOTO_TOO_LARGE');
  const bytes=Utilities.base64Decode(jpeg);
  assert_(bytes.length>=100 && (bytes[0]&255)===255 && (bytes[1]&255)===216 &&
    (bytes[2]&255)===255,'DEMO_PHOTO_NOT_JPEG');
  // CacheService is volatile and expires. Never create a Google Drive file.
  demoCache_().put('time4med:demo:photo:'+state.id,jpeg,600);
  return {ok:true,temporary:true};
}

function json_(obj) {return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);}
function deviceAuthenticated_(key) {
  const actual=props_().getProperty('DEVICE_API_KEY');
  return Boolean(actual && actual.length>=24 && typeof key==='string' && sha_(actual)===sha_(key));
}
// Device timestamps are Bangkok RTC wall time, not the later upload time.
// Reject invalid dates/future timestamps; older firmware omits the field.
function deviceLocalTime_(value,receivedAt) {
  const s=str_(value);
  assert_(/^20\d\d-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s),'DEVICE_EVENT_TIME_INVALID');
  const ms=Date.parse(s.replace(' ','T')+'+07:00');
  const received=Date.parse(receivedAt.replace(' ','T')+'+07:00');
  assert_(Number.isFinite(ms)&&Number.isFinite(received)&&ms<=received+120000&&
    new Date(ms+7*3600000).toISOString().slice(0,19).replace('T',' ')===s,
    'DEVICE_EVENT_TIME_INVALID');
  return s;
}
function postDevice_(e) {
  const p=JSON.parse((e&&e.postData&&e.postData.contents)||'{}');
  assert_(deviceAuthenticated_(p.deviceKey),'DEVICE_KEY_INVALID');
  assert_(['pullSchedule','heartbeat','intake','emergency','image','door','demoPoll','demoEvent','demoPhoto'].includes(p.action),'UNKNOWN_DEVICE_ACTION');
  if(p.action==='door'){
    assert_(typeof time4medDoorChangeFromDevice_==='function','DOOR_ADDON_NOT_INSTALLED');
    return time4medDoorChangeFromDevice_(p);
  }
  if(p.action==='demoPoll')return demoDevicePoll_(p);
  if(p.action==='demoEvent')return demoDeviceEvent_(p);
  if(p.action==='demoPhoto')return demoDevicePhoto_(p);
  if(p.action==='pullSchedule'){
    const manifest=scheduleManifest_(
      grid_('MealMedicines').rows.map(x=>safeMedicine_(x.data)));
    return {ok:true,timezone:T4M.tz,...manifest};
  }
  const patientId=upper_(p.patientId||''),event=String(p.action),deviceId=str_(p.deviceId||'S3-001');
  if(p.action==='heartbeat'){
    const bootId=str_(p.bootId),applied=p.scheduleApplied===true;
    assert_(!bootId||/^[A-Za-z0-9_-]{8,64}$/.test(bootId),'BOOT_ID_INVALID');
    assert_(!applied||bootId,'BOOT_ID_REQUIRED_FOR_SCHEDULE_ACK');
    const hash=str_(p.scheduleHash),count=Number(p.scheduleCount);
    if(applied){
      assert_(deviceId==='S3-001','SCHEDULE_ACK_DEVICE_ID_INVALID');
      assert_(/^[0-9a-f]{64}$/i.test(hash),'SCHEDULE_ACK_HASH_INVALID');
      assert_(Number.isInteger(count)&&count>=0&&count<=1000,'SCHEDULE_ACK_COUNT_INVALID');
    }
    // Optional protocol: older firmware still sends heartbeat without bootId,
    // and can never be reported as schedule-synced.
    const lock=LockService.getScriptLock();lock.waitLock(5000);
    try{
      const g=grid_('Devices'),r=g.rows.find(x=>str_(x.data.device_id)===deviceId);
      assert_(r||!applied,'SCHEDULE_ACK_DEVICE_NOT_REGISTERED');
      let matched=false;
      if(applied){
        const current=scheduleManifest_(
          grid_('MealMedicines').rows.map(x=>safeMedicine_(x.data)));
        matched=hash===current.scheduleHash&&count===current.scheduleCount;
      }
      if(r){
        if(bootId)ensureDeviceAckColumns_(g);
        const val={online_status:'ONLINE',lock_status:upper_(p.lock||'UNKNOWN'),
          last_seen:tzNow_(),wifi_rssi_dbm:Number(p.rssi)||0};
        if(g.keys.includes('current_boot_id'))val.current_boot_id=bootId;
        if(applied&&matched){
          val.schedule_ack_boot_id=bootId;val.schedule_ack_hash=hash;
          val.schedule_ack_count=String(count);val.schedule_ack_at=tzNow_();
        }
        writeRow_(g,r.index,val);
      }
      return {ok:true,receivedAt:tzNow_(),
        scheduleAckAccepted:applied?matched:false};
    }finally{lock.releaseLock();}
  }
  // The emergency button is shared by the entire cabinet. ALL is an explicit
  // cabinet-wide emergency and must not be misattributed to P001.
  if(p.action==='emergency' && (!patientId || patientId==='ALL')) {
    logActivity_('ALL',deviceId,'EMERGENCY','กดปุ่มฉุกเฉินส่วนกลางที่ตู้ยา',undefined,deviceId);
    const recipients=uniqueLineRecipients_(grid_('Users').rows.map(x=>userForEmail_(x.data.email))
      .filter(x=>x&&x.lineEnabled&&x.lineId));
    recipients.forEach(u=>{try{lineTo_(u.lineId,'Time4Med ฉุกเฉิน! กดปุ่มฉุกเฉินส่วนกลางที่ตู้ยา กรุณาตรวจสอบทันที\n\nเปิดเว็บไซต์ Time4Med:\n'+time4medWebsiteUrl_());}
      catch(err){console.error('Emergency LINE failed',String(err));}});
    return {ok:true,receivedAt:tzNow_(),patientId:'ALL'};
  }
  assert_(fixedShelf_(patientId),'INVALID_PATIENT_ID');
  if(p.action==='image'){
    const content=str_(p.jpegBase64);assert_(content.length>0&&content.length<1800000,'IMAGE_SIZE_INVALID');
    const bytes=Utilities.base64Decode(content);assert_(bytes.length>100&&bytes.length<=1200000,'IMAGE_SIZE_INVALID');
    assert_((bytes[0]&255)===255&&(bytes[1]&255)===216&&(bytes[2]&255)===255,'IMAGE_NOT_JPEG');
    const folderId=props_().getProperty('IMAGE_FOLDER_ID');assert_(folderId,'IMAGE_FOLDER_ID_MISSING');
    const receivedAt=tzNow_(), capturedAt=p.capturedAt?deviceLocalTime_(p.capturedAt,receivedAt):receivedAt;
    const clientId=str_(p.eventId);
    assert_(!clientId||/^[A-Za-z0-9_-]{8,96}$/.test(clientId),'IMAGE_EVENT_ID_INVALID');
    let filename=Utilities.getUuid()+'.jpg';
    if(clientId){
      const stableId='DEV-'+sha_(deviceId+':'+clientId).slice(0,32);
      assert_(grid_('IntakeLog').rows.some(r=>str_(r.data.event_id)===stableId&&
        upper_(r.data.patient_id)===patientId),'IMAGE_INTAKE_EVENT_NOT_FOUND');
      filename=capturedAt.replace(/[-:]/g,'').replace(' ','_')+'_'+stableId+'.jpg';
    }
    const file=DriveApp.getFolderById(folderId).createFile(Utilities.newBlob(bytes,'image/jpeg',filename));
    const g=grid_('ImageIndex'),id=Utilities.getUuid();
    // If drive_file_id column is absent, add it. Required for secure caregiver image preview.
    let col=g.keys.indexOf('drive_file_id');if(col<0){col=g.keys.length;g.sheet.getRange(T4M.cols.ImageIndex,col+1).setValue('drive_file_id');g.keys.push('drive_file_id');}
    writeRow_(g,null,{image_id:id,patient_id:patientId,filename:file.getName(),captured_at:capturedAt,
      file_size_bytes:bytes.length,transfer_status:'DRIVE',available:'TRUE',drive_file_id:file.getId()});
    return {ok:true,imageId:id};
  }
  if(p.action==='intake'){
    // A stable eventId from the S3 makes HTTPS retries idempotent.
    // Older devices without an eventId keep the existing behavior, without
    // merging two genuine confirm-button presses based on time proximity.
    const clientId=str_(p.eventId),medicineId=str_(p.medicineId);
    assert_(!clientId||/^[A-Za-z0-9_-]{8,96}$/.test(clientId),'INTAKE_EVENT_ID_INVALID');
    const stableId=clientId?'DEV-'+sha_(deviceId+':'+clientId).slice(0,32):'';
    const lock=LockService.getScriptLock();lock.waitLock(8000);
    try{
      const g=grid_('IntakeLog');
      if(stableId&&g.rows.some(r=>str_(r.data.event_id)===stableId))
        return {ok:true,duplicate:true,receivedAt:tzNow_()};
      if(medicineId){
        const med=grid_('MealMedicines').rows.map(x=>safeMedicine_(x.data))
          .find(m=>m.id===medicineId);
        assert_(med&&med.patientId===patientId&&schedulableMedicine_(med),
          'INTAKE_MEDICINE_ID_NOT_AUTHORIZED');
      }
      const receivedAt=tzNow_();
      assert_(!p.occurredAt||clientId,'INTAKE_TIMESTAMP_REQUIRES_EVENT_ID');
      const confirmedAt=p.occurredAt?deviceLocalTime_(p.occurredAt,receivedAt):receivedAt;
      const scheduledAt=p.scheduledAt?deviceLocalTime_(p.scheduledAt,receivedAt):'';
      assert_(!scheduledAt||(clientId&&p.occurredAt&&scheduledAt<=confirmedAt),'INTAKE_SCHEDULE_TIME_INVALID');
      const eventId=logActivity_(patientId,deviceId,'INTAKE_CONFIRMED',
        'มีการกดยืนยันที่อุปกรณ์ (ไม่ใช่หลักฐานว่ากลืนยาแล้ว)',
        undefined,deviceId,stableId,confirmedAt);
      // Older firmware has no due timestamp: leave scheduled_at blank.
      writeRow_(g,null,{log_id:Utilities.getUuid(),event_id:eventId,
        patient_id:patientId,medicine_id:medicineId,scheduled_at:scheduledAt,
        confirmed_at:confirmedAt,status:'CONFIRMED',
        confirmation_source:'BUTTON',created_at:receivedAt});
      return {ok:true,duplicate:false,receivedAt:receivedAt};
    }finally{lock.releaseLock();}
  }
  logActivity_(patientId,deviceId,'EMERGENCY','มีการกดปุ่มฉุกเฉิน',
    undefined,deviceId);
  if(p.action==='emergency'){
    uniqueLineRecipients_(grid_('Users').rows.map(x=>userForEmail_(x.data.email)).filter(x=>x&&x.lineEnabled&&x.lineId&&can_(x,patientId)))
      .forEach(u=>{try{lineTo_(u.lineId,'Time4Med ฉุกเฉิน! มีการกดปุ่มฉุกเฉินที่ตู้ยา ชั้น '+fixedShelf_(patientId)+' ('+patientId+') กรุณาตรวจสอบทันที\n\nเปิดเว็บไซต์ Time4Med:\n'+time4medWebsiteUrl_());}
      catch(err){console.error('Emergency line failed',err);}});
  }
  return {ok:true,receivedAt:tzNow_()};
}
function doPost(e) {
  if(e&&e.parameter&&e.parameter.t4m_form_rpc==='1')return formRpcPost_(e);
  try{return json_(postDevice_(e));}
  catch(err){console.error('Time4Med device',String(err));return json_({ok:false,error:String(err.message||err)});}
}
/** Cross-origin form transport used by existing GitHub Pages. No secrets in
 * URL, no dynamic function lookup. The same session/role checks used by the
 * Apps Script native UI remain authoritative in each called method.
 */
function formRpcDispatch_(method,args){
  const routes={
    requestOtp:[requestOtp,1],verifyOtp:[verifyOtp,2],bootstrap:[bootstrap,1],
    saveMedicine:[saveMedicine,2],disableMedicine:[disableMedicine,2],
    saveUser:[saveUser,2],readImage:[readImage,2],testLine:[testLine,1],
    logout:[logout,1],startDemo:[startDemo,2],getDemoStatus:[getDemoStatus,1],
    cancelDemo:[cancelDemo,1],getDemoPreview:[getDemoPreview,2],
    getLineReadiness:[getLineReadiness,1],saveLineRecipient:[saveLineRecipient,2],
    getSystemReadiness:[getSystemReadiness,1]
  };
  assert_(Object.prototype.hasOwnProperty.call(routes,method),'RPC_METHOD_DENIED');
  const route=routes[method];
  assert_(Array.isArray(args)&&args.length===route[1],'RPC_ARGS_INVALID');
  return route[0](...args);
}
function formRpcPost_(e){
  const p=e.parameter||{},channel=str_(p.t4m_channel),id=Number(p.t4m_id);
  // Invalid envelope cannot be used to inject HTML or run a method.
  if(!/^[a-f0-9]{48}$/.test(channel)||!Number.isSafeInteger(id)||id<1)
    return HtmlService.createHtmlOutput('Invalid Time4Med RPC envelope');
  const reply={app:'time4med-form-rpc',channel,id,ok:false};
  try{
    const raw=String(p.t4m_args||'');
    assert_(raw.length<=100000,'RPC_ARGS_INVALID');
    reply.value=formRpcDispatch_(str_(p.t4m_method),JSON.parse(raw));
    reply.ok=true;
  }catch(err){
    reply.error=String(err.message||err).slice(0,250);
  }
  // Escape script-closing sequences and JS line separators in all returned data.
  const safe=JSON.stringify(reply).replace(/</g,'\\u003c').replace(/>/g,'\\u003e')
    .replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  return HtmlService.createHtmlOutput('<!doctype html><meta charset="utf-8"><script>window.top.postMessage('+safe+
    ',"https://n4-p4t.github.io");</'+'script>')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
