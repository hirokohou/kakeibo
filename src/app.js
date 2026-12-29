// ふたりの家計簿 — PWA版
// Firebase（認証＋Firestore）で夫婦の家計簿を共有する。firebase-config.js が未設定なら「お試しモード」（この端末だけに保存）。
import { initializeApp } from "firebase/app";
import { getAuth, connectAuthEmulator, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, signOut } from "firebase/auth";
import { initializeFirestore, connectFirestoreEmulator, persistentLocalCache, persistentSingleTabManager, doc, collection, query, where, onSnapshot, setDoc, deleteDoc, getDoc, getDocs, updateDoc, arrayUnion, FieldPath, increment, deleteField } from "firebase/firestore";

const OUT=[["food","食費","#c8371e"],["eat","外食","#e07a3f"],["daily","日用品","#d9a441"],["trans","交通","#3f6e8c"],["house","住居","#5e5a54"],["util","水道光熱","#4f8c8c"],["phone","通信","#2f4858"],["med","医療","#a05a7a"],["cloth","衣服","#7a5c99"],["fun","趣味","#6b8f71"],["social","交際","#c97c6b"],["kids","子ども","#8c6d4f"],["other","その他","#9b968e"]];
const INC=[["salary","給与","#2f6b4f"],["bonus","賞与","#4f8c8c"],["side","副収入","#6b8f71"],["iother","その他","#9b968e"]];
// カテゴリは夫婦で共有して編集できる（settings/cats）。未編集なら下の初期カテゴリを使う。
// 削除は「非表示（h）」にするだけ。過去の記録の名前と色はそのまま残る。
const DEF_CATS=()=>({out:OUT.map(([k,n,c])=>({k,n,c,h:false})),in:INC.map(([k,n,c])=>({k,n,c,h:false}))});
let CATS=DEF_CATS();const CAT={};
function rebuildCat(){for(const k in CAT)delete CAT[k];for(const c of [...CATS.out,...CATS.in])CAT[c.k]={n:c.n,c:c.c}}
rebuildCat();
const normCats=d=>{const f=a=>Array.isArray(a)?a.filter(c=>c&&c.k&&c.n).map(c=>({k:String(c.k),n:String(c.n),c:/^#[0-9a-f]{6}$/i.test(c.c)?c.c:"#9b968e",h:!!c.h})):[];const o={out:f(d&&d.out),in:f(d&&d.in)};if(!o.out.length)o.out=DEF_CATS().out;if(!o.in.length)o.in=DEF_CATS().in;return o};
// 表示中のカテゴリ［キー,名前,色］。keep は、非表示にしたカテゴリの記録を編集するときに選択肢へ残すため。
const vis=(t,keep)=>{const l=CATS[t].filter(c=>!c.h).map(c=>[c.k,c.n,c.c]);const h=keep&&CATS[t].find(c=>c.k===keep&&c.h);if(h)l.push([h.k,h.n,h.c]);return l};
const $=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const pad=n=>String(n).padStart(2,"0");
const today=()=>{const d=new Date();return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`};
const yen=n=>"¥"+Math.round(n).toLocaleString("ja-JP");
const newId=(n=12)=>{const a="abcdefghjkmnpqrstuvwxyz23456789",r=crypto.getRandomValues(new Uint8Array(n));return [...r].map(x=>a[x%a.length]).join("")};
const S={type:"out",amt:"",gross:"",tgt:"amt",cat:"food",date:today(),memo:"",editId:null,month:today().slice(0,7),sel:today(),rType:"out",entries:[],budget:0,me:null,mode:"wait",names:{},members:[],fixed:[],accounts:[],memos:{},year:+today().slice(0,4),readyE:false,readyF:false,fxEdit:null,fxType:"out",hid:null};
let toastT;
const toast=m=>{const t=$("toast");t.textContent=m;t.classList.add("on");clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove("on"),2200)};

/* ================= storage ================= */
const CFG=window.FIREBASE_CONFIG||{};
const configured=!!(CFG.apiKey&&!/^YOUR|ここに/.test(CFG.apiKey));
let auth=null,db=null,unsub=[],unsubE=null,rangeKey="";
const P=(...s)=>[db,"households",S.hid,...s];
const failW=e=>{console.error(e);toast(e&&e.code==="permission-denied"?"保存が許可されませんでした":"保存に失敗しました。通信を確認してください")};
// Firestoreへの書き込みは端末内にすぐ反映され、通信が戻ると自動で送られる。だから完了を待たない。
const LK="kakeibo.local.v1";
const loadLocal=()=>{try{const o=JSON.parse(localStorage.getItem(LK)||"{}");S.entries=o.entries||[];S.budget=o.budget||0;S.fixed=o.fixed||[];S.accounts=o.accounts||[];S.memos=o.memos||{};if(o.cats){CATS=normCats(o.cats);rebuildCat()}}catch(e){}};
const saveLocal=()=>{try{localStorage.setItem(LK,JSON.stringify({entries:S.entries,budget:S.budget,fixed:S.fixed,accounts:S.accounts,memos:S.memos,cats:CATS}))}catch(e){}};
const upsert=(arr,x)=>{const i=arr.findIndex(y=>y.id===x.id);if(i>=0)arr[i]=x;else arr.push(x)};
function putEntry(e){if(S.mode==="fs"){const {id,...d}=e;const pr=setDoc(doc(...P("entries",id)),d);pr.catch(failW);return pr}else{upsert(S.entries,e);saveLocal();render()}}
function delEntry(id){if(S.mode==="fs")deleteDoc(doc(...P("entries",id))).catch(failW);else{S.entries=S.entries.filter(x=>x.id!==id);saveLocal();render()}}
function putFixed(f){if(S.mode==="fs"){const {id,...d}=f;setDoc(doc(...P("fixed",id)),d).catch(failW)}else{upsert(S.fixed,f);saveLocal();render()}}
function delFixed(id){if(S.mode==="fs")deleteDoc(doc(...P("fixed",id))).catch(failW);else{S.fixed=S.fixed.filter(x=>x.id!==id);saveLocal();render()}}
function putCats(){rebuildCat();if(S.mode==="fs")setDoc(doc(...P("settings","cats")),{out:CATS.out,in:CATS.in}).catch(failW);else saveLocal();render()}
function putBudget(v){if(S.mode==="fs")setDoc(doc(...P("settings","main")),{budget:v}).catch(failW);else{S.budget=v;saveLocal();render()}}

/* ---- 固定費の自動記録 ---- */
const nextM=m=>{let [y,n]=m.split("-").map(Number);n++;if(n>12){n=1;y++}return `${y}-${pad(n)}`};
const payDay=(m,day)=>{const [y,n]=m.split("-").map(Number);const last=new Date(y,n,0).getDate();return Math.min(day>=31?last:day,last)};
const dayTxt=d=>d>=31?"月末":d+"日";
let fxRunning=false;
async function entryExists(id){
  if(S.entries.some(e=>e.id===id))return true;
  if(S.mode!=="fs")return false;
  try{return (await getDoc(doc(...P("entries",id)))).exists()}catch(e){return true}// 確認できないときは入れない
}
async function runFixed(){
  if(fxRunning||S.mode==="wait"||(S.mode==="fs"&&!(S.readyE&&S.readyF)))return;
  fxRunning=true;let added=0;
  try{
    const now=today(),cur=now.slice(0,7);
    for(const f of S.fixed.slice()){
      if(!f.start||!(f.amt>0))continue;
      let m=f.last?nextM(f.last):f.start,last=f.last||null,guard=0;
      while(m<=cur&&guard++<36){
        const date=`${m}-${pad(payDay(m,f.day))}`;if(date>now)break;
        const id=`fx_${f.id}_${m}`;// 固定費と月からidが決まるので、二人が同時に開いても二重に入らない
        if(!(await entryExists(id))){putEntry({id,type:f.type,amt:f.amt,gross:f.type==="in"&&f.gross>0?f.gross:null,cat:f.cat,date,memo:f.memo||"",by:f.by||null,at:Date.now(),fx:f.id});added++}
        last=m;m=nextM(m);
      }
      if(last!==(f.last||null))putFixed({...f,last});
    }
  }catch(e){console.error(e)}
  fxRunning=false;
  if(added)toast(`固定費を${added}件 自動で記録しました`);
}

/* ---- Firestore購読 ---- */
// 読み取り回数（無料枠）を抑えるため、表示中の月（年間タブでは表示中の年）の記録だけを読む。
function subEntries(){
  if(S.mode!=="fs")return;
  const [a,b]=view()==="annual"?[`${S.year}-01-01`,`${S.year}-12-31`]:[`${S.month}-01`,`${S.month}-31`];
  const k=a+b;if(k===rangeKey)return;rangeKey=k;
  if(unsubE)unsubE();
  unsubE=onSnapshot(query(collection(...P("entries")),where("date",">=",a),where("date","<=",b)),{includeMetadataChanges:true},snap=>{
    S.entries=snap.docs.map(d=>({...d.data(),id:d.id}));
    if(!snap.metadata.fromCache)S.readyE=true;
    render();runFixed();
  },e=>{console.error(e);toast("記録を読み込めませんでした")});
}
function startHousehold(hid){
  S.hid=hid;S.mode="fs";S.readyE=S.readyF=false;rangeKey="";
  unsub.push(onSnapshot(collection(...P("fixed")),{includeMetadataChanges:true},snap=>{
    S.fixed=snap.docs.map(d=>({...d.data(),id:d.id}));if(!snap.metadata.fromCache)S.readyF=true;render();runFixed();
  },e=>console.error(e)));
  unsub.push(onSnapshot(doc(...P("settings","cats")),{includeMetadataChanges:true},s=>{if(s.exists()||!s.metadata.fromCache){CATS=s.exists()?normCats(s.data()):DEF_CATS();rebuildCat()}if(!s.metadata.fromCache)S.catsReady=true;render()},e=>console.error(e)));
  unsub.push(onSnapshot(collection(...P("accounts")),snap=>{S.accounts=snap.docs.map(d=>({...d.data(),id:d.id}));if(view()==="assets")render()},e=>console.error(e)));
  unsub.push(onSnapshot(doc(...P("settings","memos")),s=>{S.memos=s.exists()?(s.data().m||{}):{}},e=>console.error(e)));
  unsub.push(onSnapshot(doc(...P("settings","main")),s=>{S.budget=s.exists()?(s.data().budget||0):0;render()},e=>console.error(e)));
  unsub.push(onSnapshot(collection(...P("people")),snap=>{for(const d of snap.docs)S.names[d.id]=d.data().name||"";render()},e=>console.error(e)));
  unsub.push(onSnapshot(doc(db,"households",hid),s=>{S.members=s.exists()?(s.data().members||[]):[];if(view()==="settings")renderSettings()},e=>console.error(e)));
  gate("app");
}
function stopAll(){for(const u of unsub)u();unsub=[];if(unsubE)unsubE();unsubE=null;rangeKey="";Object.assign(S,{hid:null,entries:[],fixed:[],accounts:[],memos:{},budget:0,names:{},members:[],catsReady:false});CATS=DEF_CATS();rebuildCat()}

/* ================= 画面の切り替え（ログイン／参加／アプリ） ================= */
function gate(g){
  for(const n of ["wait","login","setup"])$("g-"+n).hidden=g!==n;
  document.body.classList.toggle("gated",g!=="app");
  $("gear").hidden=g!=="app";
  if(g!=="app"){for(const n of VIEWS)$("v-"+n).hidden=true;document.body.classList.remove("inview")}
  else render();
  setStatus();
}
function setStatus(){
  const st=$("st");st.className="chip "+(S.mode==="fs"?(navigator.onLine?"ok":"local"):S.mode==="local"?"local":"");
  st.lastElementChild.textContent=S.mode==="fs"?(navigator.onLine?"共有中":"オフライン"):S.mode==="local"?"お試し":"読み込み中…";
  $("localNote").hidden=S.mode!=="local";
  $("save").disabled=S.mode==="wait";
}
addEventListener("online",setStatus);addEventListener("offline",setStatus);

// 招待リンク（?join=コード）で開かれたとき
try{const j=new URLSearchParams(location.search).get("join");if(j){sessionStorage.setItem("join",j);history.replaceState(null,"",location.pathname+location.hash)}}catch(e){}
const pendingJoin=()=>{try{return sessionStorage.getItem("join")||""}catch(e){return ""}};

let signup=false,pendingName="";
function loginMode(s){signup=s;$("mLogin").classList.toggle("on",!s);$("mSignup").classList.toggle("on",s);$("nameRow").hidden=!s;$("lGo").textContent=s?"登録する":"ログイン";$("lPass").autocomplete=s?"new-password":"current-password";$("lErr").textContent=""}
$("mLogin").onclick=()=>loginMode(false);$("mSignup").onclick=()=>loginMode(true);
const authMsg=e=>({"auth/invalid-email":"メールアドレスの形が正しくありません","auth/missing-password":"パスワードを入力してください","auth/weak-password":"パスワードは6文字以上にしてください","auth/email-already-in-use":"このメールアドレスはすでに登録されています。「ログイン」から入ってください","auth/invalid-credential":"メールアドレスかパスワードが違います","auth/wrong-password":"メールアドレスかパスワードが違います","auth/user-not-found":"メールアドレスかパスワードが違います","auth/too-many-requests":"試行回数が多すぎます。しばらく待ってからお試しください","auth/network-request-failed":"通信できませんでした。電波を確認してください"}[e&&e.code]||"うまくいきませんでした（"+(e&&e.code||"不明なエラー")+"）");
$("loginForm").onsubmit=async ev=>{
  ev.preventDefault();const mail=$("lMail").value.trim(),pass=$("lPass").value,name=$("lName").value.trim();
  if(signup&&!name){$("lErr").textContent="表示名を入力してください";return}
  $("lGo").disabled=true;$("lErr").textContent="";
  try{
    if(signup){pendingName=name;const c=await createUserWithEmailAndPassword(auth,mail,pass);setDoc(doc(db,"users",c.user.uid),{name},{merge:true}).catch(()=>{})}
    else await signInWithEmailAndPassword(auth,mail,pass);
  }catch(e){$("lErr").textContent=authMsg(e)}
  $("lGo").disabled=false;
};
$("lReset").onclick=async()=>{
  const mail=$("lMail").value.trim();if(!mail){$("lErr").textContent="メールアドレスを入力してから押してください";return}
  try{await sendPasswordResetEmail(auth,mail);toast("パスワード再設定のメールを送りました")}catch(e){$("lErr").textContent=authMsg(e)}
};
async function myName(){if(pendingName)return pendingName;try{const s=await getDoc(doc(db,"users",S.me));return (s.exists()&&s.data().name)||""}catch(e){return ""}}
$("sCreate").onclick=async()=>{
  $("sCreate").disabled=true;
  try{
    const hid=newId(12);
    await setDoc(doc(db,"households",hid),{members:[S.me],created:Date.now()});
    await setDoc(doc(db,"households",hid,"people",S.me),{name:await myName()});
    const nm=await myName();await setDoc(doc(db,"users",S.me),nm?{hid,name:nm}:{hid},{merge:true});
    startHousehold(hid);toast("家計簿を作りました。設定から相手を招待できます");
  }catch(e){console.error(e);toast("作成できませんでした。通信を確認してください")}
  $("sCreate").disabled=false;
};
$("sJoin").onclick=async()=>{
  const code=$("sCode").value.trim().toLowerCase().replace(/[^a-z0-9]/g,"");
  if(code.length<8){$("sErr").textContent="招待コードを確認してください";return}
  $("sJoin").disabled=true;$("sErr").textContent="";
  try{
    await updateDoc(doc(db,"households",code),{members:arrayUnion(S.me)});
    await setDoc(doc(db,"households",code,"people",S.me),{name:await myName()});
    const nm=await myName();await setDoc(doc(db,"users",S.me),nm?{hid:code,name:nm}:{hid:code},{merge:true});
    try{sessionStorage.removeItem("join")}catch(e){}
    startHousehold(code);toast("家計簿に参加しました");
  }catch(e){console.error(e);$("sErr").textContent=e&&(e.code==="permission-denied"||e.code==="not-found")?"招待コードが見つかりません。もう一度確認してください":"参加できませんでした。通信を確認してください"}
  $("sJoin").disabled=false;
};
const doLogout=async()=>{if(S.mode==="fs"&&getPushDoc())await pushOff();stopAll();S.mode="wait";await signOut(auth);location.hash="input"};
$("sOut").onclick=doLogout;$("logout").onclick=doLogout;

async function boot(){
  if(!configured){S.mode="local";loadLocal();S.names={};gate("app");runFixed();return}
  const app=initializeApp(CFG);
  auth=getAuth(app);
  try{db=initializeFirestore(app,{localCache:persistentLocalCache({tabManager:persistentSingleTabManager()})})}
  catch(e){db=initializeFirestore(app,{})}
  if(CFG.emulator){connectAuthEmulator(auth,"http://127.0.0.1:9099",{disableWarnings:true});connectFirestoreEmulator(db,"127.0.0.1",8085)}// 開発中のテスト用
  onAuthStateChanged(auth,async u=>{
    if(!u){stopAll();S.me=null;S.mode="wait";gate("login");return}
    S.me=u.uid;$("acct").textContent=u.email||"";
    gate("wait");
    let hid=null;
    try{const s=await getDoc(doc(db,"users",u.uid));hid=s.exists()?s.data().hid||null:null}catch(e){console.error(e)}
    if(hid)startHousehold(hid);
    else{$("sCode").value=pendingJoin();S.mode="wait";gate("setup")}
  });
}

/* ================= 入力 ================= */
const who=id=>S.mode!=="fs"?"この端末":(S.names[id]||(id===S.me?"あなた":"メンバー"));
// テンキー：7 8 9 ⌫ / 4 5 6 C / 1 2 3 [記録] / 00 0(横長) [記録]
const KEYS=[["7"],["8"],["9"],["⌫","bs","1文字消す"],["4"],["5"],["6"],["C","clr","全部消す"],["1"],["2"],["3"],["00"],["0","z0"]];
$("keys").innerHTML=KEYS.map(([k,c,l])=>`<button data-k="${k}"${c?` class="${c}"`:""} aria-label="${l||k}">${k}</button>`).join("")+`<button class="save" id="save"></button>`;
$("keys").onclick=e=>{const b=e.target.closest("button[data-k]");if(b)press(b.dataset.k)};
// 収入のときは「手取り」「額面」のうち選んでいる方（S.tgt）にテンキーの数字が入る
function press(k){const t=S.type==="in"?S.tgt:"amt";let v=S[t];if(k==="C")v="";else if(k==="⌫")v=v.slice(0,-1);else if(v.length<9)v=(v+k).replace(/^0+/,"");S[t]=v;drawAmt()}
function drawAmt(){
  const inc=S.type==="in",n=+S.amt||0,g=+S.gross||0,a=$("amt"),b=$("gross");
  a.textContent=n.toLocaleString("ja-JP");a.classList.toggle("z",!n);
  b.textContent=g.toLocaleString("ja-JP");b.classList.toggle("z",!g);
  document.querySelector(".amtcard").classList.toggle("inc",inc);
  $("netLbl").hidden=$("grossRow").hidden=!inc;
  $("netRow").classList.toggle("on",!inc||S.tgt==="amt");$("grossRow").classList.toggle("on",inc&&S.tgt==="gross");
  $("grossDiff").textContent=inc&&g&&n&&g>=n?`差し引き ${yen(g-n)}`:"";
}
const setTgt=t=>{if(S.type!=="in")return;S.tgt=t;drawAmt()};
$("netRow").onclick=()=>setTgt("amt");$("grossRow").onclick=()=>setTgt("gross");
for(const [id,t] of [["netRow","amt"],["grossRow","gross"]])$(id).onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setTgt(t)}};
function drawCats(){
  const list=vis(S.type,S.editId?S.cat:null);if(!list.some(c=>c[0]===S.cat))S.cat=list[0][0];
  $("cats").innerHTML=list.map(([k,n,c])=>`<button class="cat${k===S.cat?" on":""}" data-c="${esc(k)}" role="radio" aria-checked="${k===S.cat}"><i style="background:${esc(c)}"></i>${esc(n)}</button>`).join("");
  const on=$("cats").querySelector(".cat.on");if(on){const box=$("cats");const l=on.offsetLeft-box.offsetLeft;if(l<box.scrollLeft||l+on.offsetWidth>box.scrollLeft+box.clientWidth)box.scrollLeft=Math.max(0,l-8)}
}
$("cats").onclick=e=>{const b=e.target.closest("button");if(b){S.cat=b.dataset.c;for(const x of $("cats").children){const on=x===b;x.classList.toggle("on",on);x.setAttribute("aria-checked",on)}}};
function drawInput(){
  $("tOut").classList.toggle("on",S.type==="out");$("tIn").classList.toggle("on",S.type==="in");
  $("fDate").value=S.date;$("fMemo").value=S.memo;drawAmt();drawCats();
  const s=$("save");s.classList.toggle("i",S.type==="in");
  s.innerHTML=S.editId?"変更を<br>保存":"記録<br>する";s.setAttribute("aria-label",S.editId?"変更を保存":(S.type==="out"?"支出を記録する":"収入を記録する"));
  const [dy,dm,dd]=S.date.split("-").map(Number);$("dateTxt").textContent=`${dm}/${dd}(${"日月火水木金土"[new Date(dy,dm-1,dd).getDay()]})`;
  $("editbar").hidden=!S.editId;
}
$("tOut").onclick=()=>{S.type="out";S.tgt="amt";drawInput()};
$("tIn").onclick=()=>{S.type="in";drawInput()};
$("fDate").onchange=e=>{S.date=e.target.value||today();drawInput()};
$("fMemo").oninput=e=>{S.memo=e.target.value;sugShow()};

/* ---------- メモの候補 ----------
   入力したメモを settings/memos に {キー:{t:メモ,y:支出/収入,c:カテゴリ,n:回数,at:最後に使った時刻}} として夫婦で共有する。
   キーごとに書くので、ふたりが同時に記録しても上書きし合わない。候補を消すと x:true（今月の記録から復活しないように）。 */
const memoKey=(y,t)=>{let h=2166136261;for(const ch of y+"\u0001"+t){h^=ch.codePointAt(0);h=Math.imul(h,16777619)}return "k"+(h>>>0).toString(36)};
// ひらがな/カタカナ、全角/半角、大文字/小文字を区別せずに探す
const fold=t=>String(t).normalize("NFKC").toLowerCase().replace(/[\u3041-\u3096]/g,c=>String.fromCharCode(c.charCodeAt(0)+96)).replace(/\s+/g,"");
function rememberMemo(e){
  const t=(e.memo||"").trim();if(!t)return;const k=memoKey(e.type,t),now=Date.now(),old=S.memos[k];
  S.memos[k]={t,y:e.type,c:e.cat,n:((old&&!old.x&&old.n)||0)+1,at:now};
  if(S.mode==="fs")setDoc(doc(...P("settings","memos")),{m:{[k]:{t,y:e.type,c:e.cat,n:old&&old.x?1:increment(1),at:now,x:deleteField()}}},{merge:true}).catch(e=>console.warn("memo",e));
  else saveLocal();
}
function forgetMemo(k){
  const m=S.memos[k];if(!m)return;S.memos[k]={...m,x:true};
  if(S.mode==="fs")setDoc(doc(...P("settings","memos")),{m:{[k]:{t:m.t,y:m.y,x:true,at:Date.now()}}},{merge:true}).catch(failW);else saveLocal();
}
// 候補のもと：共有の履歴＋（まだ履歴にない）読み込み済みの記録と固定費のメモ
function memoPool(){
  const pool=new Map();
  const add=(y,t,c,n,at)=>{t=(t||"").trim();if(!t)return;const k=memoKey(y,t);const m=S.memos[k];if(m&&m.x)return;const p=pool.get(k);
    if(!p)pool.set(k,{k,t,y,c,n,at});else{p.n=Math.max(p.n,n);if(at>p.at){p.at=at;p.c=c}}};
  for(const k in S.memos){const m=S.memos[k];if(!m.x)add(m.y,m.t,m.c,m.n||1,m.at||0)}
  for(const e of S.entries)add(e.type,e.memo,e.cat,1,e.at||0);
  for(const f of S.fixed)add(f.type,f.memo,f.cat,1,f.at||0);
  return [...pool.values()];
}
let sugList=[],sugAct=-1;
function sugShow(){
  const box=$("sug"),q=fold(S.memo);
  if(!q||document.activeElement!==$("fMemo")){sugHide();return}
  sugList=memoPool().filter(m=>m.y===S.type).map(m=>{const f=fold(m.t),i=f.indexOf(q);return {...m,f,i}})
    .filter(m=>m.i>=0&&m.f!==q)
    .sort((a,b)=>((a.i===0?0:1)-(b.i===0?0:1))||(b.n-a.n)||(b.at-a.at)).slice(0,6);
  if(!sugList.length){sugHide();return}
  sugAct=-1;
  box.innerHTML=sugList.map((m,i)=>{const c=CAT[m.c];
    // 一致した部分を目立たせる（元の文字列と fold 後の長さが同じときだけ）
    let txt=esc(m.t);if(fold(m.t).length===m.t.replace(/\s+/g,"").length&&!/\s/.test(m.t))txt=esc(m.t.slice(0,m.i))+"<mark>"+esc(m.t.slice(m.i,m.i+q.length))+"</mark>"+esc(m.t.slice(m.i+q.length));
    return `<li><button class="pick" role="option" id="sg${i}" data-i="${i}" tabindex="-1"><i style="background:${c?c.c:"#9b968e"}"></i><span>${txt}</span><small>${c?esc(c.n):""}</small></button><button class="rm" data-rm="${i}" tabindex="-1" aria-label="候補から「${esc(m.t)}」を消す">×</button></li>`}).join("");
  box.hidden=false;$("fMemo").setAttribute("aria-expanded","true");
}
function sugHide(){$("sug").hidden=true;$("sug").innerHTML="";$("fMemo").setAttribute("aria-expanded","false");$("fMemo").removeAttribute("aria-activedescendant");sugList=[]}
function sugPick(i){
  const m=sugList[i];if(!m)return;S.memo=m.t;$("fMemo").value=m.t;
  if(m.c&&CAT[m.c]&&vis(S.type).some(([k])=>k===m.c)){S.cat=m.c;drawCats();const b=document.querySelector(`#cats [data-c="${m.c}"]`);if(b)b.scrollIntoView({block:"nearest",inline:"center"})}
  sugHide();$("fMemo").blur();
}
// 押したときにメモ欄のフォーカス（キーボード）が外れないようにする
$("sug").addEventListener("pointerdown",e=>e.preventDefault());
$("sug").onclick=e=>{const r=e.target.closest("[data-rm]");if(r){const m=sugList[+r.dataset.rm];if(m){forgetMemo(m.k);toast(`「${m.t}」を候補から消しました`)}sugShow();return}
  const b=e.target.closest(".pick");if(b)sugPick(+b.dataset.i)};
$("fMemo").addEventListener("focus",sugShow);
$("fMemo").addEventListener("blur",()=>setTimeout(()=>{if(document.activeElement!==$("fMemo"))sugHide()},150));
$("fMemo").addEventListener("keydown",e=>{
  if($("sug").hidden)return;
  if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();sugAct=(sugAct+(e.key==="ArrowDown"?1:-1)+sugList.length+1)%(sugList.length+1)-0;if(sugAct===sugList.length)sugAct=-1;
    document.querySelectorAll("#sug .pick").forEach((b,i)=>b.classList.toggle("act",i===sugAct));
    if(sugAct>=0)$("fMemo").setAttribute("aria-activedescendant","sg"+sugAct);else $("fMemo").removeAttribute("aria-activedescendant")}
  else if(e.key==="Enter"&&sugAct>=0){e.preventDefault();sugPick(sugAct)}
  else if(e.key==="Escape")sugHide();
});
function resetForm(){S.amt="";S.gross="";S.tgt="amt";S.memo="";S.editId=null;drawInput()}
$("save").onclick=()=>{
  const n=+S.amt||0;if(!n){toast(S.type==="in"?"手取りの金額を入力してください":"金額を入力してください");if(S.type==="in")setTgt("amt");return}
  const g=S.type==="in"?(+S.gross||0):0;
  if(g&&g<n){toast("額面が手取りより少なくなっています");setTgt("gross");return}
  const old=S.editId&&S.entries.find(x=>x.id===S.editId);
  const e={...(old||{}),id:S.editId||Date.now().toString(36)+newId(5),type:S.type,amt:n,gross:g||null,cat:S.cat,date:S.date,memo:S.memo.trim(),by:old?old.by||null:S.me,at:old?old.at:Date.now()};
  const pr=putEntry(e);rememberMemo(e);toast(old?"変更しました":`${CAT[e.cat].n} ${yen(n)} を記録しました`);
  if(!old&&pr)pr.then(()=>notifyPartner(e.id),()=>{});
  S.month=e.date.slice(0,7);S.sel=e.date;resetForm();
};
$("cancelEdit").onclick=()=>{resetForm();location.hash="calendar"};
let delArm=0;
$("delBtn").onclick=()=>{
  if(Date.now()-delArm>3000){delArm=Date.now();$("delBtn").textContent="もう一度で削除";return}
  $("delBtn").textContent="削除";delEntry(S.editId);toast("削除しました");resetForm();location.hash="calendar";
};
function edit(id){
  const e=S.entries.find(x=>x.id===id);if(!e)return;
  Object.assign(S,{editId:id,type:e.type,amt:String(e.amt),gross:e.gross?String(e.gross):"",tgt:"amt",cat:e.cat,date:e.date,memo:e.memo||""});
  delArm=0;$("delBtn").textContent="削除";location.hash="input";drawInput();
}
document.addEventListener("keydown",e=>{
  if(document.body.classList.contains("gated")||view()!=="input"||/INPUT|SELECT|TEXTAREA/.test(e.target.tagName))return;
  if(/^[0-9]$/.test(e.key))press(e.key);else if(e.key==="Backspace")press("⌫");else if(e.key==="Enter")$("save").click();
});

/* ================= 共通 ================= */
const inMonth=()=>S.entries.filter(e=>e.date&&e.date.startsWith(S.month));
const sum=(a,t)=>a.filter(e=>e.type===t).reduce((s,e)=>s+(+e.amt||0),0);
// 収入の額面：額面を入れていない収入は、額面＝手取りとして数える
const grossTxt=a=>{const inc=a.filter(e=>e.type==="in");if(!inc.some(e=>e.gross))return "";const G=inc.reduce((s,e)=>s+(+e.gross||+e.amt||0),0),N=inc.reduce((s,e)=>s+(+e.amt||0),0);return `収入の額面 ${yen(G)} ／ 差し引かれた額 ${yen(G-N)}（税金・社会保険など）`};
const showGross=(id,a)=>{const t=grossTxt(a);$(id).textContent=t;$(id).hidden=!t};
const totHTML=a=>{const o=sum(a,"out"),i=sum(a,"in");return `<div>収入<b class="num" style="color:var(--inc)">${yen(i)}</b></div><div>支出<b class="num" style="color:var(--acc)">${yen(o)}</b></div><div>収支<b class="num">${(i-o<0?"−":"")+yen(Math.abs(i-o))}</b></div>`};
const rowHTML=(e,showDate)=>{const c=CAT[e.cat]||{n:"その他",c:"#9b968e"};
  return `<li><button data-id="${esc(e.id)}"><i style="background:${c.c}">${esc(c.n[0])}</i><span class="t">${esc(e.memo||c.n)}${e.fx?`<span class="tag">固定</span>`:""}<small>${showDate?esc(+e.date.slice(5,7)+"/"+ +e.date.slice(8))+" · ":""}${esc(c.n)}${e.gross?" · 額面 "+yen(e.gross):""} · ${esc(who(e.by))}</small></span><span class="v num${e.type==="in"?" p":""}">${e.type==="in"?"+":""}${yen(e.amt)}</span></button></li>`};
const sortE=a=>a.slice().sort((x,y)=>y.date.localeCompare(x.date)||(y.at||0)-(x.at||0));
for(const l of ["dayList","monList"])$(l).onclick=e=>{const b=e.target.closest("button[data-id]");if(b)edit(b.dataset.id)};
function shiftMonth(d){let [y,m]=S.month.split("-").map(Number);m+=d;if(m<1){m=12;y--}if(m>12){m=1;y++}S.month=`${y}-${pad(m)}`;
  S.sel=S.month===today().slice(0,7)?today():S.month+"-01";render()}
/* 年月を選ぶ小さな画面：月の表示を押すと開く */
let mpY=0,mpMode="m";// m=月を選ぶ（カレンダー・レポート） y=年を選ぶ（年間）
function goMonth(k){S.month=k;S.sel=S.month===today().slice(0,7)?today():S.month+"-01";closeMp();render()}
function drawMp(){
  $("mpNow").textContent=mpMode==="y"?"今年":"今月";
  if(mpMode==="y"){const now=+today().slice(0,4);
    $("mpYear").textContent=`${mpY}〜${mpY+11}年`;
    $("mpGrid").innerHTML=[...Array(12)].map((_,i)=>{const y=mpY+i;return `<button data-y="${y}" class="${y===S.year?"on":y===now?"now":""}" aria-pressed="${y===S.year}">${y}年</button>`}).join("");return}
  $("mpYear").textContent=`${mpY}年`;const cur=today().slice(0,7);
  $("mpGrid").innerHTML=[...Array(12)].map((_,i)=>{const k=`${mpY}-${pad(i+1)}`;return `<button data-k="${k}" class="${k===S.month?"on":k===cur?"now":""}" aria-pressed="${k===S.month}">${i+1}月</button>`}).join("");
}
function openMp(btn,mode){
  mpMode=mode||"m";mpY=mpMode==="y"?S.year-8:+S.month.slice(0,4);drawMp();
  const r=btn.getBoundingClientRect();$("mpop").style.top=Math.round(r.bottom+8)+"px";
  $("mback").hidden=$("mpop").hidden=false;($("mpGrid").querySelector(".on")||$("mpNow")).focus();
}
function closeMp(){$("mback").hidden=$("mpop").hidden=true}
document.querySelectorAll(".mlabel").forEach(b=>b.onclick=()=>openMp(b));
$("mpPrev").setAttribute("aria-label","前へ");$("mpNext").setAttribute("aria-label","次へ");
$("mpPrev").onclick=()=>{mpY-=mpMode==="y"?12:1;drawMp()};$("mpNext").onclick=()=>{mpY+=mpMode==="y"?12:1;drawMp()};
$("ylabel").onclick=()=>openMp($("ylabel"),"y");
$("mpGrid").onclick=e=>{const y=e.target.closest("button[data-y]");if(y){S.year=+y.dataset.y;closeMp();render();return}const b=e.target.closest("button[data-k]");if(b)goMonth(b.dataset.k)};
$("mpNow").onclick=()=>{if(mpMode==="y"){S.year=+today().slice(0,4);closeMp();render()}else goMonth(today().slice(0,7))};
$("mpClose").onclick=closeMp;$("mback").onclick=closeMp;
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("mpop").hidden)closeMp()});
addEventListener("hashchange",closeMp);
document.querySelectorAll(".pm").forEach(b=>b.onclick=()=>shiftMonth(-1));
document.querySelectorAll(".nm").forEach(b=>b.onclick=()=>shiftMonth(1));

/* ================= カレンダー ================= */
function renderCal(){
  const [y,m]=S.month.split("-").map(Number);const a=inMonth();
  $("calTot").innerHTML=totHTML(a);
  const first=new Date(y,m-1,1).getDay(),days=new Date(y,m,0).getDate(),t=today();
  const by={};for(const e of a){const k=e.date;by[k]=by[k]||{o:0,i:0};by[k][e.type==="in"?"i":"o"]+=+e.amt||0}
  let h=["日","月","火","水","木","金","土"].map((d,i)=>`<div class="h${i===0?" s":i===6?" a":""}">${d}</div>`).join("");
  for(let i=0;i<first;i++)h+=`<div class="d x"></div>`;
  for(let d=1;d<=days;d++){const k=`${S.month}-${pad(d)}`,v=by[k];
    h+=`<button class="d${k===t?" t":""}${k===S.sel?" sel":""}" data-d="${k}"><span class="num">${d}</span>${v&&v.o?`<small class="num">${v.o.toLocaleString()}</small>`:""}${v&&v.i?`<small class="num p">+${v.i.toLocaleString()}</small>`:""}</button>`}
  $("cal").innerHTML=h;
  const de=sortE(a.filter(e=>e.date===S.sel));
  $("dayLabel").textContent=S.sel.startsWith(S.month)?`${m}月${+S.sel.slice(8)}日の記録`:"";
  $("dayTot").textContent=de.length?"支出 "+yen(sum(de,"out")):"";
  $("dayList").innerHTML=de.length?de.map(e=>rowHTML(e,false)).join(""):`<li class="empty" style="display:block">この日の記録はまだありません</li>`;
}
$("cal").onclick=e=>{const b=e.target.closest("button[data-d]");if(!b)return;
  if(b.dataset.d===S.sel){S.date=S.sel;location.hash="input";toast(`${+S.sel.slice(5,7)}/${+S.sel.slice(8)} の記録を入力`);return}
  S.sel=b.dataset.d;renderCal()};

/* ================= レポート ================= */
function renderReport(){
  const a=inMonth(),out=sum(a,"out"),left=S.budget-out;
  $("left").textContent=S.budget?(left<0?"−":"")+yen(Math.abs(left)):"未設定";
  $("left").style.color=S.budget&&left<0?"var(--acc)":"";
  $("meter").style.width=(S.budget?Math.min(100,out/S.budget*100):0)+"%";$("meter").className=S.budget&&left<0?"over":"";
  $("usedTxt").textContent=S.budget?`${yen(out)} / ${yen(S.budget)}（${Math.round(out/S.budget*100)}%）`:"予算を決めると残りが表示されます";
  $("repTot").innerHTML=totHTML(a);showGross("repGross",a);
  $("rOut").classList.toggle("on",S.rType==="out");$("rIn").classList.toggle("on",S.rType==="in");
  const g={};for(const e of a)if(e.type===S.rType)g[e.cat]=(g[e.cat]||0)+(+e.amt||0);
  const rows=Object.entries(g).sort((x,y)=>y[1]-x[1]),T=rows.reduce((s,r)=>s+r[1],0);
  // 円グラフ：カテゴリの名前と割合をグラフの上に表示（細すぎる部分は下の一覧だけ）
  const R=104,SW=72,C=2*Math.PI*R,pct=v=>{const p=v/T*100;return (p>=99.95?"100":p.toFixed(1))+"%"};
  let svg=`<circle cx="150" cy="150" r="${R}" fill="none" stroke="var(--key)" stroke-width="${SW}"/>`,lab="";const placed=[];
  if(T){let acc=0;
    for(const [k,v] of rows){const c=CAT[k]||{n:k,c:"#999"},L=v/T*C;
      svg+=`<circle cx="150" cy="150" r="${R}" fill="none" stroke="${c.c}" stroke-width="${SW}" stroke-dasharray="${L} ${C-L}" stroke-dashoffset="${-acc}" transform="rotate(-90 150 150)"/>`;
      if(rows.length>1)svg+=`<line x1="150" y1="150" x2="${150+(R+SW/2)*Math.cos(acc/C*2*Math.PI-Math.PI/2)}" y2="${150+(R+SW/2)*Math.sin(acc/C*2*Math.PI-Math.PI/2)}" stroke="var(--card)" stroke-width="1.5"/>`;
      const t=(acc+L/2)/C*2*Math.PI-Math.PI/2,x=150+R*Math.cos(t),y=150+R*Math.sin(t),nm=c.n.length>6?c.n.slice(0,5)+"…":c.n,fs=v/T>=0.1?13:11;
      // 多い順に置いていき、すでに置いたラベルと重なるものは出さない（下の一覧で見られる）
      const bw=Math.max(nm.length*(fs-1),5*fs*0.62)/2+2,bh=fs+3,box=[x-bw,y-bh,x+bw,y+bh];
      if(v/T>=0.03&&!placed.some(q=>box[0]<q[2]&&box[2]>q[0]&&box[1]<q[3]&&box[3]>q[1])){placed.push(box);
        lab+=`<text x="${x.toFixed(1)}" y="${(y-2).toFixed(1)}" text-anchor="middle" font-size="${fs}" font-weight="700" class="num">${esc(pct(v))}</text><text x="${x.toFixed(1)}" y="${(y+fs).toFixed(1)}" text-anchor="middle" font-size="${fs-1}" font-weight="600">${esc(nm)}</text>`}
      acc+=L}
    svg+=`<circle cx="150" cy="150" r="${R-SW/2}" fill="var(--card)"/>`}
  svg+=`<g fill="#fff" stroke="#0007" stroke-width="2.2" paint-order="stroke" stroke-linejoin="round">${lab}</g>`;
  svg+=`<text x="150" y="140" text-anchor="middle" font-size="16" font-weight="700" fill="var(--ink)">${S.rType==="out"?"支出":"収入"}</text><text x="150" y="166" text-anchor="middle" font-size="20" font-weight="700" fill="var(--ink)" class="num">${esc(yen(T))}</text>`;
  $("donut").innerHTML=svg;
  $("donut").setAttribute("aria-label",`${S.rType==="out"?"支出":"収入"}のカテゴリ別の割合`+rows.map(([k,v])=>`、${(CAT[k]||{n:k}).n} ${pct(v)}`).join(""));
  // カテゴリごとの月の合計（多い順）
  const cnt={};for(const e of a)if(e.type===S.rType)cnt[e.cat]=(cnt[e.cat]||0)+1;
  $("bars").innerHTML=rows.length?rows.map(([k,v])=>{const c=CAT[k]||{n:k,c:"#999"};return `<li><i style="background:${c.c}"></i><span class="n">${esc(c.n)}<small class="num">${esc(pct(v))} · ${cnt[k]}件</small></span><b class="num">${yen(v)}</b><div class="tr"><div style="width:${v/rows[0][1]*100}%;background:${c.c}"></div></div></li>`}).join(""):`<li class="empty">この月の${S.rType==="out"?"支出":"収入"}はまだありません</li>`;
  const w={};for(const e of a)if(e.type==="out"){const k=e.by||"";w[k]=(w[k]||0)+(+e.amt||0)}
  const wr=Object.entries(w).sort((x,y)=>y[1]-x[1]);
  $("who").innerHTML=wr.length?wr.map(([k,v])=>`<div class="b"><span>${esc(who(k))}</span><div class="tr"><div style="width:${out?v/out*100:0}%;background:var(--ink)"></div></div><span class="num">${yen(v)}</span></div>`).join(""):`<div class="empty">今月の支出はまだありません</div>`;
  const ms=sortE(a);
  $("monList").innerHTML=ms.length?ms.map(e=>rowHTML(e,true)).join(""):`<li class="empty" style="display:block">この月の記録はまだありません</li>`;
}
$("rOut").onclick=()=>{S.rType="out";renderReport()};
$("rIn").onclick=()=>{S.rType="in";renderReport()};
$("budBtn").onclick=()=>{const b=$("budEdit");b.hidden=!b.hidden;$("budIn").value=S.budget||"";if(!b.hidden)$("budIn").focus()};
$("budSave").onclick=()=>{const v=Math.max(0,parseInt(String($("budIn").value).replace(/[^\d]/g,""))||0);putBudget(v);$("budEdit").hidden=true;toast("予算を保存しました")};

/* ================= 年間 ================= */
const signY=n=>(n<0?"−":n>0?"+":"")+yen(Math.abs(n));
let yMonths=[];
function renderAnnual(){
  const y=S.year;$("ylabel").textContent=`${y}年`;
  const all=S.entries.filter(e=>e.date&&e.date.startsWith(y+"-"));
  yMonths=[...Array(12)].map((_,i)=>{const k=`${y}-${pad(i+1)}`,a=all.filter(e=>e.date.startsWith(k));return{k,m:i+1,i:sum(a,"in"),o:sum(a,"out"),n:a.length}});
  const I=sum(all,"in"),O=sum(all,"out"),B=I-O;
  $("yBalLbl").textContent=`${y}年の収支`;
  $("yBal").textContent=signY(B);$("yBal").className="big num "+(B<0?"neg":B>0?"pos":"");
  const used=yMonths.filter(m=>m.n).length;
  showGross("yGross",all);
  $("yTot").innerHTML=`<div>収入<b class="num" style="color:var(--inc)">${yen(I)}</b></div><div>支出<b class="num" style="color:var(--acc)">${yen(O)}</b></div><div>月平均の支出<b class="num">${yen(used?O/used:0)}</b></div>`;
  const cur=today().slice(0,7);
  $("yRows").innerHTML=yMonths.map(m=>{const b=m.i-m.o,fut=m.k>cur&&!m.n;
    return `<tr><td><button data-k="${m.k}" aria-label="${m.m}月のレポート">${m.m}月<span class="sub">›</span></button></td><td class="num${fut?" dim":""}">${m.i?yen(m.i):"—"}</td><td class="num${fut?" dim":""}">${m.o?yen(m.o):"—"}</td><td class="num ${m.n?(b<0?"neg":b>0?"pos":""):"dim"}">${m.n?signY(b):"—"}</td></tr>`}).join("");
  $("yFoot").innerHTML=`<tr><td>合計</td><td class="num">${yen(I)}</td><td class="num">${yen(O)}</td><td class="num ${B<0?"neg":B>0?"pos":""}">${signY(B)}</td></tr>`;
  const g={};for(const e of all)if(e.type==="out")g[e.cat]=(g[e.cat]||0)+(+e.amt||0);
  const rows=Object.entries(g).sort((a,b)=>b[1]-a[1]);
  $("yCats").innerHTML=rows.length?rows.map(([k,v])=>{const c=CAT[k]||{n:k,c:"#999"};return `<div class="b"><span>${esc(c.n)}</span><div class="tr"><div style="width:${v/O*100}%;background:${c.c}"></div></div><span class="num">${yen(v)}</span></div>`}).join(""):`<div class="empty">この年の支出はまだありません</div>`;
  drawYChart();
}
function drawYChart(){
  const s=$("yChart");const W=s.clientWidth,H=s.clientHeight;if(!W||!yMonths.length)return;
  const top=14,bot=22,left=4,max=Math.max(1,...yMonths.map(m=>Math.max(m.i,m.o)));
  const cw=(W-left)/12,bw=Math.max(3,Math.min(12,cw*0.32)),ph=H-top-bot;
  let h=`<line x1="0" x2="${W}" y1="${H-bot}" y2="${H-bot}" stroke="var(--line)"/><text x="${left}" y="10" font-size="10" fill="var(--mut)">最大 ${esc(yen(max))}</text>`;
  yMonths.forEach((m,i)=>{const cx=left+cw*i+cw/2,hi=m.i/max*ph,ho=m.o/max*ph;
    if(hi)h+=`<rect x="${cx-bw-1}" y="${H-bot-hi}" width="${bw}" height="${hi}" rx="2" fill="var(--inc)"/>`;
    if(ho)h+=`<rect x="${cx+1}" y="${H-bot-ho}" width="${bw}" height="${ho}" rx="2" fill="var(--acc)"/>`;
    h+=`<text x="${cx}" y="${H-6}" text-anchor="middle" font-size="10" fill="var(--mut)">${m.m}</text>`});
  s.innerHTML=h;
}
const yro=new ResizeObserver(drawYChart);yro.observe($("yChart"));
$("yRows").onclick=e=>{const b=e.target.closest("button[data-k]");if(!b)return;S.month=b.dataset.k;S.sel=S.month+"-01";location.hash="report"};
$("py").onclick=()=>{S.year--;render()};
$("ny").onclick=()=>{S.year++;render()};

/* ================= 固定費 ================= */
$("fxDay").innerHTML=[...Array(28)].map((_,i)=>`<option value="${i+1}">${i+1}日</option>`).join("")+`<option value="31">月末</option>`;
function fxCats(sel){const list=vis(S.fxType,sel);$("fxCat").innerHTML=list.map(([k,n])=>`<option value="${k}"${k===sel?" selected":""}>${n}</option>`).join("")}
function fxSeg(){$("fOut").classList.toggle("on",S.fxType==="out");$("fIn").classList.toggle("on",S.fxType==="in");$("fxGrossRow").hidden=S.fxType!=="in";$("fxAmtLbl").textContent=S.fxType==="in"?"手取り ¥":"金額 ¥"}
$("fOut").onclick=()=>{S.fxType="out";fxSeg();fxCats()};
$("fIn").onclick=()=>{S.fxType="in";fxSeg();fxCats()};
let fxDelArm=0;
function openFx(id){
  const f=id?S.fixed.find(x=>x.id===id):null;S.fxEdit=f?f.id:null;S.fxType=f?f.type:"out";
  $("fxTitle").textContent=f?"固定費を編集":"固定費を追加";
  $("fxMemo").value=f?f.memo||"":"";$("fxAmt").value=f?f.amt:"";$("fxGross").value=f&&f.gross?f.gross:"";$("fxDay").value=f?String(f.day):"25";
  fxSeg();fxCats(f?f.cat:(CAT.house&&!CATS.out.find(c=>c.k==="house").h?"house":""));
  $("fxNowRow").hidden=!!f;$("fxNow").checked=true;$("fxDel").hidden=!f;$("fxDel").textContent="削除";fxDelArm=0;
  $("fxForm").hidden=false;$("fxNew").hidden=true;$("fxMemo").focus();
}
function closeFx(){$("fxForm").hidden=true;$("fxNew").hidden=false;S.fxEdit=null}
$("fxNew").onclick=()=>openFx(null);
$("fxCancel").onclick=closeFx;
$("fxSave").onclick=()=>{
  const amt=parseInt(String($("fxAmt").value).replace(/[^\d]/g,""))||0;
  const gross=S.fxType==="in"?(parseInt(String($("fxGross").value).replace(/[^\d]/g,""))||0):0;
  if(gross&&gross<amt){toast("額面が手取りより少なくなっています");return}
  if(!amt){toast("金額を入力してください");return}
  const memo=$("fxMemo").value.trim();if(!memo){toast("名前を入力してください");return}
  const old=S.fxEdit&&S.fixed.find(x=>x.id===S.fxEdit),cur=today().slice(0,7);
  const f=old?{...old,type:S.fxType,amt,gross:gross||null,cat:$("fxCat").value,day:+$("fxDay").value,memo}
    :{id:"f"+newId(10),type:S.fxType,amt,gross:gross||null,cat:$("fxCat").value,day:+$("fxDay").value,memo,by:S.me,start:$("fxNow").checked?cur:nextM(cur),last:null,at:Date.now()};
  putFixed(f);toast(old?"固定費を変更しました（まだ記録していない分から反映）":"固定費を登録しました");closeFx();
  if(S.mode==="fs"){upsert(S.fixed,f)}
  runFixed();
};
$("fxDel").onclick=()=>{
  if(Date.now()-fxDelArm>3000){fxDelArm=Date.now();$("fxDel").textContent="もう一度で削除";return}
  delFixed(S.fxEdit);toast("固定費を削除しました（記録済みの分は残ります）");closeFx();
};
function renderFixed(){
  const out=S.fixed.filter(f=>f.type==="out").reduce((s,f)=>s+(+f.amt||0),0),inc=S.fixed.filter(f=>f.type==="in").reduce((s,f)=>s+(+f.amt||0),0);
  $("fxTot").textContent=yen(out);
  $("fxInc").textContent=inc?`固定の収入 ${yen(inc)} ／ 差し引き ${signY(inc-out)}`:"";
  const list=S.fixed.slice().sort((a,b)=>(a.type>b.type?-1:a.type<b.type?1:0)||a.day-b.day);
  $("fxList").innerHTML=list.length?list.map(f=>{const c=CAT[f.cat]||{n:"その他",c:"#9b968e"};
    const nx=f.last?nextM(f.last):f.start;const nm=nx?+nx.split("-")[1]:0;
    return `<li><button data-f="${esc(f.id)}"><i style="background:${c.c}">${esc(c.n[0])}</i><span class="t">${esc(f.memo||c.n)}<small>毎月${esc(dayTxt(f.day))} · ${esc(c.n)}${f.gross?" · 額面 "+yen(f.gross):""}${nx?` · 次回 ${nm}/${payDay(nx,f.day)}`:""}</small></span><span class="v num${f.type==="in"?" p":""}">${f.type==="in"?"+":""}${yen(f.amt)}</span></button></li>`}).join("")
    :`<li class="empty" style="display:block">家賃・保険・スマホ代・サブスクなど、毎月決まった出費を登録しておくと自動で記録されます</li>`;
}
$("fxList").onclick=e=>{const b=e.target.closest("button[data-f]");if(b)openFx(b.dataset.f)};

/* ================= 資産 ================= */
// 口座（accounts）ごとに月ごとの残高 hist{"YYYY-MM":円} を持つ。その月に入力がなければ、前の月の残高のままとして数える。
// 月の残高はフィールド単位で書くので、夫婦が同時に別の口座・別の月を更新しても上書きし合わない。
const KINDS=[["bank","銀行","#3f6e8c"],["sec","証券・投資","#2f6b4f"],["cash","現金","#d9a441"],["emoney","電子マネー","#e07a3f"],["other","その他","#9b968e"],["debt","ローン・借入","#c8371e"]];
const KIND=Object.fromEntries(KINDS.map(([k,n,c])=>[k,{n,c}]));
const SHARED="";
const meKey=()=>S.mode==="fs"?S.me:"me";
const ownerName=o=>o===SHARED?"ふたり共有":S.mode!=="fs"?"あなた":(S.names[o]||(o===S.me?"あなた":"メンバー"));
const owners=()=>{const l=S.mode==="fs"?[...S.members]:["me"];const me=meKey();l.sort((a,b)=>(a===me?-1:b===me?1:0));for(const a of S.accounts)if(a.owner!==SHARED&&a.owner&&!l.includes(a.owner))l.push(a.owner);return [...l,SHARED]};
const curM=()=>today().slice(0,7);
const sgn=a=>a.kind==="debt"?-1:1;
// 月 m の時点の残高（その月以前で最後に入れた値）。まだ口座がなければ null
function balAt(a,m){let k=null;for(const x in a.hist||{})if(x<=m&&(!k||x>k))k=x;return k?{v:+a.hist[k]||0,m:k}:null}
const lastBal=a=>balAt(a,"9999-12");
const totalAt=(m,list=S.accounts)=>list.reduce((s,a)=>{const b=balAt(a,m);return s+(b?b.v*sgn(a):0)},0);
const addM=(m,d)=>{let [y,mo]=m.split("-").map(Number);mo+=d;while(mo<1){mo+=12;y--}while(mo>12){mo-=12;y++}return `${y}-${pad(mo)}`};
const yenS=n=>(n<0?"-":"")+yen(Math.abs(n));
const parseYen=v=>{const t=String(v).replace(/[^\d]/g,"");return t===""?null:parseInt(t,10)};

function putBal(a,m,v){
  a.hist={...(a.hist||{}),[m]:v};a.at=Date.now();a.by=S.me;
  if(S.mode==="fs")updateDoc(doc(...P("accounts",a.id)),new FieldPath("hist",m),v,"at",a.at,"by",S.me).catch(failW);
  else saveLocal();
}
function putAccount(a,isNew){
  if(S.mode==="fs"){const {id,...d}=a;
    if(isNew)setDoc(doc(...P("accounts",id)),d).catch(failW);
    else updateDoc(doc(...P("accounts",id)),{name:a.name,kind:a.kind,owner:a.owner}).catch(failW);
    upsert(S.accounts,a)}
  else{upsert(S.accounts,a);saveLocal()}
}
function delAccount(id){S.accounts=S.accounts.filter(x=>x.id!==id);if(S.mode==="fs")deleteDoc(doc(...P("accounts",id))).catch(failW);else saveLocal()}

$("asKind").innerHTML=KINDS.map(([k,n])=>`<option value="${k}">${n}</option>`).join("");
let asEdit=null,asDelArm=0;
function asHint(){const debt=$("asKind").value==="debt";$("asBalLbl").textContent=debt?"借入残高 ¥":"残高 ¥";
  const m=curM();$("asHint").textContent=(asEdit?`残高は${+m.slice(5)}月の残高として記録されます。`:"")+(debt?"ローン・借入は、合計から差し引いて数えます。":"")+(asEdit?"解約した口座は、残高を0にするとこれまでの推移を残せます。":"")}
$("asKind").onchange=asHint;
function openAs(id){
  const a=id?S.accounts.find(x=>x.id===id):null;asEdit=a?a.id:null;
  $("asTitle").textContent=a?"口座を編集":"口座を追加";
  $("asOwner").innerHTML=owners().map(o=>`<option value="${esc(o)}">${esc(ownerName(o))}</option>`).join("");
  $("asName").value=a?a.name:"";$("asKind").value=a?a.kind:"bank";$("asOwner").value=a?a.owner:meKey();
  const b=a&&lastBal(a);$("asBal").value=b?b.v:"";
  $("asDel").hidden=!a;$("asDel").textContent="削除";asDelArm=0;asHint();
  $("asForm").hidden=false;$("asNew").hidden=true;closeBulk();$("asName").focus();
}
function closeAs(){$("asForm").hidden=true;$("asNew").hidden=false;asEdit=null}
$("asNew").onclick=()=>openAs(null);
$("asCancel").onclick=closeAs;
$("asSave").onclick=()=>{
  const name=$("asName").value.trim();if(!name){toast("名前を入力してください");return}
  const v=parseYen($("asBal").value),m=curM();
  const old=asEdit&&S.accounts.find(x=>x.id===asEdit);
  if(old){
    putAccount({...old,name,kind:$("asKind").value,owner:$("asOwner").value},false);
    const a=S.accounts.find(x=>x.id===old.id),b=lastBal(a);
    if(v!==null&&!(b&&b.m===m&&b.v===v))putBal(a,m,v);
    toast("口座を変更しました");
  }else{
    if(v===null){toast("残高を入力してください（0でもOK）");return}
    putAccount({id:"a"+newId(10),name,kind:$("asKind").value,owner:$("asOwner").value,hist:{[m]:v},at:Date.now(),by:S.me,created:Date.now()},true);
    toast("口座を登録しました");
  }
  closeAs();render();
};
$("asDel").onclick=()=>{
  if(Date.now()-asDelArm>3000){asDelArm=Date.now();$("asDel").textContent="もう一度で削除（推移からも消えます）";return}
  delAccount(asEdit);toast("口座を削除しました");closeAs();render();
};

// 月に1回：全部の口座の残高をまとめて入れる
const bulkList=()=>S.accounts.slice().sort(asSort);
function openBulk(){
  if(!S.accounts.length){toast("先に口座を追加してください");openAs(null);return}
  const m=curM();$("asBulkTitle").textContent=`${+m.slice(5)}月の残高を更新`;
  $("asBulkRows").innerHTML=bulkList().map(a=>{const b=lastBal(a);
    return `<label class="abr"><span>${esc(a.name)}<small>${esc(ownerName(a.owner))} · ${b?(b.m===m?"今月入力済み":`${+b.m.slice(5)}月 ${yen(b.v)}`):"未入力"}</small></span><input class="num" inputmode="numeric" data-a="${esc(a.id)}" value="${b?b.v:""}" placeholder="0" autocomplete="off"></label>`}).join("");
  $("asBulkForm").hidden=false;$("asBulk").hidden=true;closeAs();
}
function closeBulk(){$("asBulkForm").hidden=true;$("asBulk").hidden=false}
$("asBulk").onclick=openBulk;$("asBulkCancel").onclick=closeBulk;
$("asBulkSave").onclick=()=>{
  const m=curM();let n=0;
  for(const inp of $("asBulkRows").querySelectorAll("input[data-a]")){
    const a=S.accounts.find(x=>x.id===inp.dataset.a),v=parseYen(inp.value);if(!a||v===null)continue;
    const b=lastBal(a);if(b&&b.m===m&&b.v===v)continue;
    putBal(a,m,v);n++;
  }
  closeBulk();toast(`${+m.slice(5)}月の残高を記録しました（${n}件）`);render();
};

const asSort=(a,b)=>{const o=owners();return (o.indexOf(a.owner)-o.indexOf(b.owner))||(KINDS.findIndex(k=>k[0]===a.kind)-KINDS.findIndex(k=>k[0]===b.kind))||((a.created||0)-(b.created||0))};
let asMonths=[];
function renderAssets(){
  const m=curM(),tot=totalAt(m),prev=totalAt(addM(m,-1));
  const hasPrev=S.accounts.some(a=>balAt(a,addM(m,-1)));
  $("asTot").textContent=yenS(tot);
  $("asDiff").textContent=hasPrev?`先月末から ${signY(tot-prev)}`:"";
  const own=owners().map(o=>[o,S.accounts.filter(a=>a.owner===o)]).filter(([,l])=>l.length);
  $("asOwn").innerHTML=own.length>1?own.slice(0,3).map(([o,l])=>`<div>${esc(ownerName(o))}<b class="num">${esc(yenS(totalAt(m,l)))}</b></div>`).join(""):"";
  $("asOwn").hidden=own.length<2;$("asOwn").style.gridTemplateColumns=`repeat(${Math.min(3,own.length)},minmax(0,1fr))`;
  // 推移：最初に入力した月から今月まで（最大12か月）
  let first=m;for(const a of S.accounts)for(const k in a.hist||{})if(k<first)first=k;
  const start=first<addM(m,-11)?addM(m,-11):first;asMonths=[];for(let k=start;k<=m;k=addM(k,1))asMonths.push({k,v:totalAt(k)});
  $("asChartCard").hidden=!S.accounts.length;drawAsChart();
  $("asBulk").hidden=!S.accounts.length||!$("asBulkForm").hidden;
  $("asLists").innerHTML=S.accounts.length?own.map(([o,l])=>`<div class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(ownerName(o))}</h2><b class="num">${esc(yenS(totalAt(m,l)))}</b></div><ul class="list">${l.slice().sort(asSort).map(a=>{const k=KIND[a.kind]||KIND.other,b=lastBal(a);
      const when=!b?"未入力":b.m===m?`${new Date(a.at||Date.now()).getMonth()+1}/${new Date(a.at||Date.now()).getDate()}更新`:`<span class="old">${+b.m.slice(5)}月の残高</span>`;
      return `<li><button data-as="${esc(a.id)}"><i style="background:${k.c}">${esc(k.n[0])}</i><span class="t">${esc(a.name)}<small>${esc(k.n)} · ${when}</small></span><span class="v num${a.kind==="debt"?" m":""}">${a.kind==="debt"?"-":""}${b?yen(b.v):"—"}</span></button></li>`}).join("")}</ul></div>`).join("")
    :`<div class="card"><p class="sub" style="margin:0">銀行・証券・現金など、口座ごとに残高を登録すると、ふたりの資産の合計がわかります。月に1回「今月の残高をまとめて更新」で残高を入れると、推移をグラフで見られます。</p></div>`;
}
function drawAsChart(){
  const s=$("asChart");const W=s.clientWidth,H=s.clientHeight;if(!W||!asMonths.length)return;
  const top=16,bot=22,ph=H-top-bot,vals=asMonths.map(x=>x.v),max=Math.max(1,...vals),min=Math.min(0,...vals),rng=max-min||1;
  const n=asMonths.length,cw=W/Math.max(n,6),bw=Math.max(6,Math.min(26,cw*0.55)),y0=top+ph*(max/rng);
  let h=`<line x1="0" x2="${W}" y1="${y0}" y2="${y0}" stroke="var(--line)"/>`;
  asMonths.forEach((x,i)=>{const cx=cw*i+cw/2,hh=Math.abs(x.v)/rng*ph,last=i===n-1;
    if(hh)h+=`<rect x="${cx-bw/2}" y="${x.v>=0?y0-hh:y0}" width="${bw}" height="${Math.max(1,hh)}" rx="3" fill="${x.v<0?"var(--acc)":"var(--inc)"}" opacity="${last?1:.55}"/>`;
    const mo=+x.k.slice(5);h+=`<text x="${cx}" y="${H-6}" text-anchor="middle" font-size="10" fill="var(--mut)">${mo===1||i===0?esc(x.k.slice(2,4)+"/"):""}${mo}</text>`});
  const lx=cw*(n-1)+cw/2,lv=asMonths[n-1].v;
  h+=`<text x="${Math.min(W-2,Math.max(2,lx))}" y="11" text-anchor="${lx>W-40?"end":lx<40?"start":"middle"}" font-size="11" font-weight="700" fill="var(--ink)">${esc(yenS(lv))}</text>`;
  s.innerHTML=h;
}
new ResizeObserver(drawAsChart).observe($("asChart"));
$("asLists").onclick=e=>{const b=e.target.closest("button[data-as]");if(b){openAs(b.dataset.as);scrollTo({top:$("asForm").offsetTop-10,behavior:"smooth"})}};

/* ================= 通知（Web Push） ================= */
// 記録を保存したら、通知用サーバー（Cloudflare Worker）に「相手に知らせて」と頼む。中身はサーバーがFirestoreから読む。
const PUSH=window.PUSH_CONFIG||{};
const pushReady=()=>!!(PUSH.url&&PUSH.vapid);
async function notifyPartner(id){
  if(!pushReady()||S.mode!=="fs"||S.members.length<2||!auth.currentUser)return;
  try{const t=await auth.currentUser.getIdToken();
    await fetch(PUSH.url.replace(/\/$/,"")+"/notify",{method:"POST",headers:{Authorization:"Bearer "+t,"Content-Type":"application/json"},body:JSON.stringify({hid:S.hid,id}),keepalive:true})}
  catch(e){console.warn("notify",e)}
}
const PK="kakeibo.pushdoc";
const isIOS=/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
const standalone=()=>matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;
const pushSupported=()=>"serviceWorker" in navigator&&"PushManager" in window&&"Notification" in window;
const u8=s=>{s=s.replace(/-/g,"+").replace(/_/g,"/");while(s.length%4)s+="=";return Uint8Array.from(atob(s),c=>c.charCodeAt(0))};
async function devKey(endpoint){const h=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(endpoint)));return [...h.slice(0,8)].map(b=>b.toString(16).padStart(2,"0")).join("")}
const getPushDoc=()=>{try{return localStorage.getItem(PK)||""}catch(e){return ""}};
const setPushDoc=v=>{try{v?localStorage.setItem(PK,v):localStorage.removeItem(PK)}catch(e){}};
async function currentSub(){try{const r=await navigator.serviceWorker.getRegistration();return r?await r.pushManager.getSubscription():null}catch(e){return null}}
async function renderPush(){
  const card=$("pushCard");card.hidden=!(pushReady()&&S.mode==="fs");if(card.hidden)return;
  const txt=$("pushTxt"),btn=$("pushBtn");btn.hidden=false;btn.disabled=false;
  if(!pushSupported()){btn.hidden=true;txt.textContent=isIOS&&!standalone()?"ホーム画面に追加した家計簿アプリから開くと、通知を設定できます（Safariでは設定できません）。":"この端末では通知を使えません（iPhoneは iOS 16.4 以降が必要です）。";return}
  if(Notification.permission==="denied"){btn.hidden=true;txt.textContent="通知がオフになっています。iPhoneの「設定」→「通知」→「家計簿」で通知を許可してから、もう一度開いてください。";return}
  const sub=await currentSub();const on=!!(sub&&getPushDoc().startsWith(S.me+"_"));
  txt.textContent=on?"この端末で通知を受け取っています。相手が記録すると通知が届きます。":"相手が記録したとき、この端末に通知を届けます。";
  btn.textContent=on?"通知をやめる":"通知を受け取る";btn.dataset.on=on?"1":"";
}
$("pushBtn").onclick=async()=>{
  const btn=$("pushBtn");
  if(btn.dataset.on){btn.disabled=true;await pushOff();toast("この端末の通知をやめました");renderPush();return}
  let perm;try{perm=await Notification.requestPermission()}catch(e){perm="default"}// iPhoneでは、ボタンを押した直後に呼ぶ必要がある
  if(perm!=="granted"){toast("通知が許可されませんでした");renderPush();return}
  btn.disabled=true;
  try{
    const reg=await navigator.serviceWorker.ready;
    let sub=await reg.pushManager.getSubscription();
    if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:u8(PUSH.vapid)});
    const id=S.me+"_"+await devKey(sub.endpoint);
    await setDoc(doc(...P("push",id)),{uid:S.me,sub:JSON.stringify(sub.toJSON()),at:Date.now(),ua:navigator.userAgent.slice(0,120)});
    setPushDoc(id);toast("通知をオンにしました");
  }catch(e){console.error(e);toast("通知を設定できませんでした")}
  renderPush();
};
async function pushOff(){
  const id=getPushDoc();setPushDoc("");
  try{const s=await currentSub();if(s)await s.unsubscribe()}catch(e){}
  if(id&&S.hid&&id.startsWith(S.me+"_"))try{await deleteDoc(doc(...P("push",id)))}catch(e){}
}

/* ================= 設定 ================= */
const inviteURL=()=>location.origin+location.pathname+"?join="+S.hid;
async function copy(t,msg){try{await navigator.clipboard.writeText(t);toast(msg)}catch(e){toast("コピーできませんでした。長押しで選択してください")}}
function renderSettings(){
  renderCats();renderPush();
  const fs=S.mode==="fs";
  $("code").textContent=fs?S.hid:"（お試しモードでは使えません）";
  $("copyLink").disabled=$("copyCode").disabled=$("saveName").disabled=$("logout").disabled=!fs;
  $("members").innerHTML=fs?S.members.map(id=>`<li><span class="t">${esc(S.names[id]||"（名前未設定）")}${id===S.me?' <span class="tag">あなた</span>':""}</span></li>`).join(""):`<li class="empty" style="display:block">—</li>`;
  if(document.activeElement!==$("myName"))$("myName").value=fs?(S.names[S.me]||""):"";
}
$("copyLink").onclick=()=>copy(inviteURL(),"招待リンクをコピーしました。LINEなどで送ってください");
$("copyCode").onclick=()=>copy(S.hid,"招待コードをコピーしました");
$("saveName").onclick=()=>{const n=$("myName").value.trim();if(!n){toast("表示名を入力してください");return}
  setDoc(doc(...P("people",S.me)),{name:n}).catch(failW);setDoc(doc(db,"users",S.me),{name:n},{merge:true}).catch(failW);toast("表示名を保存しました")};
// CSVの書き出し
const csvQ=v=>{const s=String(v??"");return /[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s};
const csvRow=a=>a.map(csvQ).join(",");
async function allEntries(){
  if(S.mode!=="fs")return S.entries;
  return (await getDocs(collection(...P("entries")))).docs.map(d=>({...d.data(),id:d.id}));
}
const ENTRY_HEAD=["日付","区分","カテゴリ","金額（収入は手取り）","額面","メモ","記録した人","固定費"];
const entryRows=all=>all.slice().sort((a,b)=>a.date.localeCompare(b.date)).map(e=>[e.date,e.type==="in"?"収入":"支出",(CAT[e.cat]||{n:e.cat}).n,e.amt,e.type==="in"&&e.gross?e.gross:"",e.memo||"",who(e.by),e.fx?"○":""]);
function download(lines,name){
  const blob=new Blob(["\ufeff"+lines.join("\r\n")],{type:"text/csv"});
  const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
$("csv").onclick=async()=>{
  let all;try{all=await allEntries()}catch(e){toast("読み込めませんでした");return}
  download([csvRow(ENTRY_HEAD),...entryRows(all).map(csvRow)],`kakeibo-${today()}.csv`);toast(`${all.length}件を書き出しました`);
};
// 相談用：家計の全体がわかるように、いくつかの表を1つのファイルにまとめる（表ごとに「■」の見出し行）
$("csvAll").onclick=async()=>{
  let all;try{all=await allEntries()}catch(e){toast("読み込めませんでした");return}
  const L=[],sec=(title,note,head,rows)=>{if(L.length)L.push("");L.push(csvRow(["■ "+title]));if(note)L.push(csvRow([note]));L.push(csvRow(head));for(const r of rows)L.push(csvRow(r))};
  L.push(csvRow(["ふたりの家計簿 書き出し日",today()]));
  // 月ごとの収支
  const mon={};for(const e of all){const m=e.date.slice(0,7),x=mon[m]||(mon[m]={i:0,g:0,o:0,f:0});
    if(e.type==="in"){x.i+=+e.amt||0;x.g+=+(e.gross||e.amt)||0}else{x.o+=+e.amt||0;if(e.fx)x.f+=+e.amt||0}}
  sec("月ごとの収支","収入は手取り。額面を入れていない収入は、額面＝手取りとして数えています。",["月","収入（手取り）","収入（額面）","支出","うち固定費","収支（手取り−支出）"],
    Object.keys(mon).sort().map(m=>{const x=mon[m];return [m,x.i,x.g,x.o,x.f,x.i-x.o]}));
  // 月ごとのカテゴリ別の支出
  const cats=[...new Set(all.filter(e=>e.type==="out").map(e=>e.cat))].sort((a,b)=>all.filter(e=>e.cat===b).reduce((s,e)=>s+(+e.amt||0),0)-all.filter(e=>e.cat===a).reduce((s,e)=>s+(+e.amt||0),0));
  sec("月ごとのカテゴリ別の支出","",["月",...cats.map(k=>(CAT[k]||{n:k}).n)],
    Object.keys(mon).sort().map(m=>[m,...cats.map(k=>all.filter(e=>e.type==="out"&&e.cat===k&&e.date.startsWith(m)).reduce((s,e)=>s+(+e.amt||0),0))]));
  // 固定費
  sec("固定費","毎月自動で記録される支出・収入。収入の金額は手取り。",["区分","名前","カテゴリ","金額","額面","毎月の日","登録した人"],
    S.fixed.slice().sort((a,b)=>(a.type>b.type?-1:1)||a.day-b.day).map(f=>[f.type==="in"?"収入":"支出",f.memo||"",(CAT[f.cat]||{n:f.cat}).n,f.amt,f.type==="in"&&f.gross?f.gross:"",dayTxt(f.day),who(f.by)]));
  // 口座
  const acs=S.accounts.slice().sort(asSort);
  sec("口座（今の残高）","ローン・借入は、資産の合計から差し引く残高です。",["名前","種類","だれの","残高","残高を入れた月"],
    acs.map(a=>{const b=lastBal(a);return [a.name,(KIND[a.kind]||KIND.other).n,ownerName(a.owner),b?b.v:"",b?b.m:""]}));
  // 資産の推移（月末）
  let first=null;for(const a of acs)for(const k in a.hist||{})if(!first||k<first)first=k;
  const ms=[];if(first)for(let k=first;k<=curM();k=addM(k,1))ms.push(k);
  sec("資産の推移（月末）","その月に入力がない口座は、前に入れた残高のままとして数えています。ローン・借入はマイナス。",["月",...acs.map(a=>a.name),"合計"],
    ms.map(m=>[m,...acs.map(a=>{const b=balAt(a,m);return b?b.v*sgn(a):""}),totalAt(m,acs)]));
  // 記録
  sec("すべての記録","",ENTRY_HEAD,entryRows(all));
  download(L,`kakeibo-soudan-${today()}.csv`);toast("家計のデータをまとめて書き出しました");
};

/* ================= カテゴリの編集 ================= */
const PALETTE=["#c8371e","#e07a3f","#d9a441","#c97c6b","#a05a7a","#7a5c99","#3f6e8c","#2f4858","#4f8c8c","#2f6b4f","#6b8f71","#8c6d4f","#5e5a54","#9b968e"];
const CE={t:"out",k:null,c:PALETTE[0],arm:0};
const canEditCats=()=>S.mode==="local"||(S.mode==="fs"&&S.catsReady);
function renderCats(){
  $("cOut").classList.toggle("on",CE.t==="out");$("cIn").classList.toggle("on",CE.t==="in");
  const l=CATS[CE.t].filter(c=>!c.h),ok=canEditCats();
  $("catList").innerHTML=l.map((c,i)=>`<li><button class="ce" data-k="${esc(c.k)}"${ok?"":" disabled"}><i style="background:${esc(c.c)}">${esc(c.n[0])}</i><span class="t">${esc(c.n)}</span></button><button class="mv" data-mv="-1" data-k="${esc(c.k)}" aria-label="${esc(c.n)}を上へ"${i&&ok?"":" disabled"}>↑</button><button class="mv" data-mv="1" data-k="${esc(c.k)}" aria-label="${esc(c.n)}を下へ"${i<l.length-1&&ok?"":" disabled"}>↓</button></li>`).join("");
  $("catAdd").disabled=!ok;
}
function catPal(){$("catPal").innerHTML=PALETTE.map(c=>`<button class="sw${c===CE.c?" on":""}" data-c="${c}" style="background:${c}" aria-label="色 ${c}" aria-pressed="${c===CE.c}"></button>`).join("")}
function openCat(k){
  const c=k?CATS[CE.t].find(x=>x.k===k):null;CE.k=c?c.k:null;
  const used=new Set(CATS[CE.t].filter(x=>!x.h).map(x=>x.c));CE.c=c?c.c:(PALETTE.find(x=>!used.has(x))||PALETTE[0]);
  $("catTitle").textContent=c?"カテゴリを変更":(CE.t==="out"?"支出のカテゴリを追加":"収入のカテゴリを追加");
  $("catName").value=c?c.n:"";$("catDel").hidden=!c;$("catDel").textContent="削除";CE.arm=0;
  catPal();$("catForm").hidden=false;$("catAdd").hidden=true;$("catName").focus();
}
function closeCat(){$("catForm").hidden=true;$("catAdd").hidden=false;CE.k=null}
$("cOut").onclick=()=>{CE.t="out";closeCat();renderCats()};
$("cIn").onclick=()=>{CE.t="in";closeCat();renderCats()};
$("catAdd").onclick=()=>openCat(null);
$("catCancel").onclick=closeCat;
$("catPal").onclick=e=>{const b=e.target.closest("button[data-c]");if(b){CE.c=b.dataset.c;catPal()}};
$("catList").onclick=e=>{
  const m=e.target.closest("button[data-mv]");
  if(m){if(!canEditCats())return;const a=CATS[CE.t],vl=a.filter(c=>!c.h),i=vl.findIndex(c=>c.k===m.dataset.k),j=i+(+m.dataset.mv);if(j<0||j>=vl.length)return;
    const ai=a.indexOf(vl[i]),aj=a.indexOf(vl[j]);[a[ai],a[aj]]=[a[aj],a[ai]];putCats();return}
  const b=e.target.closest("button.ce");if(b&&canEditCats())openCat(b.dataset.k);
};
$("catSave").onclick=()=>{
  if(!canEditCats()){toast("読み込み中です。少し待ってからもう一度お試しください");return}
  const n=$("catName").value.trim();if(!n){toast("カテゴリ名を入力してください");return}
  const a=CATS[CE.t];
  if(a.some(c=>!c.h&&c.n===n&&c.k!==CE.k)){toast("同じ名前のカテゴリがあります");return}
  if(CE.k){const c=a.find(x=>x.k===CE.k);if(c){c.n=n;c.c=CE.c}}
  else{const hid=a.find(c=>c.h&&c.n===n);if(hid){hid.h=false;hid.c=CE.c}else a.push({k:"c"+newId(6),n,c:CE.c,h:false})}
  putCats();closeCat();toast("カテゴリを保存しました");
};
$("catDel").onclick=()=>{
  const a=CATS[CE.t];if(a.filter(c=>!c.h).length<=1){toast("カテゴリは1つ以上必要です");return}
  if(Date.now()-CE.arm>3000){CE.arm=Date.now();$("catDel").textContent="もう一度で削除";return}
  const c=a.find(x=>x.k===CE.k);if(c)c.h=true;putCats();closeCat();toast("削除しました（過去の記録はそのまま残ります）");
};

/* ================= ルーティング ================= */
const VIEWS=["input","calendar","report","annual","fixed","assets","settings"];
const view=()=>VIEWS.includes(location.hash.slice(1))?location.hash.slice(1):"input";
function render(){
  if(document.body.classList.contains("gated"))return;
  const v=view();subEntries();
  for(const n of VIEWS)$("v-"+n).hidden=n!==v;
  document.body.classList.toggle("inview",v==="input");
  document.querySelectorAll(".tabs a").forEach(a=>a.classList.toggle("on",a.dataset.t===v));
  const [y,m]=S.month.split("-");document.querySelectorAll(".mlabel").forEach(b=>b.textContent=`${y}年${+m}月`);
  ({input:drawInput,calendar:renderCal,report:renderReport,annual:renderAnnual,fixed:renderFixed,assets:renderAssets,settings:renderSettings})[v]();
}
addEventListener("hashchange",()=>{render();scrollTo(0,0)});
document.body.classList.add("gated");
boot();

if("serviceWorker" in navigator&&location.protocol==="https:")navigator.serviceWorker.register("./sw.js").catch(()=>{});
