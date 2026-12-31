/* 記一筆／修改一筆。先點類別，金額用自己的計算機按鍵，不跳系統鍵盤。 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/contexts/ToastContext';
import { Icon, type IconName } from '@/components/Icon';
import Seg from '@/components/shared/Seg';
import { localToday } from '@/lib/tripDays';
import type { HEntry, Household, Kind } from '@/lib/household/types';
import { categoriesOf, defaultOf, OTHER, type Category } from '@/lib/household/categories';
import { evaluate, press, pretty, tokens } from '@/lib/household/calc';
import { draftOf, draftScope, findDuplicate, hasFix, homeUrl, isOver, isSolo, mayDeleteEntry, maybeSame, needsWho, recentTitles, spaced, toggleWho, viewOf, withPayer, ymOf, type Candidate, type Draft, type View } from '@/lib/household/ledger';
import { useAfterRead, useBack, useInert } from '@/lib/household/hooks';
import { keepDraft, readDraft, useAddMember, useDeleteEntry, useNearby, useRemoveMember, useSaveCategory, useSaveEntry } from '@/lib/household/api';
import { codeOf, DUP_APART, DUP_SAME, DUP_T, dupText, errorText, MSG_CHANGED_ENTRY, MSG_GONE, MSG_MEMBER_USED, MSG_SETTLED_EDIT } from '@/lib/household/messages';
import { SCOPE } from '@/components/household/EntryRow';
import { AddPanel, EMPTY, type NewItem } from '@/components/household/AddPanel';
import { Dialog } from '@/components/household/BottomSheet';
import { CatIcon, Chip, day, Face, memberOf, TitleBar, twd, Warn } from '@/components/household/bits';
import ShareSheet, { type Adding } from './ShareSheet';
import { KINDS } from './CategoryPage';

const KEYS = [...'789', '÷', 'AC', ...'456', '×', 'del', ...'123', '+', 'ok', '00', '0', '.', '−'];
const KEY_ICON: Record<string, [IconName, string]> = {
  '÷': ['divide', '除'], '×': ['close', '乘'], '+': ['add', '加'], '−': ['minus', '減'], del: ['erase', '刪一個字'],
};
const DESKTOP: Record<string, string> = { '*': '×', '/': '÷', '-': '−', Backspace: 'del', Delete: 'AC' };

/** 名稱沒填時存的是類別名稱；打開時還原成沒填，換類別才會跟著換 */
const openDraft = (e: HEntry, me: string): Draft => { const d = draftOf(e, me); return d.title === d.category ? { ...d, title: '' } : d; };

/* view＝從首頁哪一邊按進來的：個人、家用先選好，全部才照類別 */
const blank = (me: string, date: string, view: View): Draft => ({
  newId: crypto.randomUUID(), kind: 'out', date, expr: '', title: '', category: OTHER, emoji: '', auto: true,
  payer: me, mode: 'self', who: [], fix: {}, scope: view === 'all' ? 'personal' : view, scopeSet: view !== 'all',
});

/** 補記上個月的帳，多半是月底那幾天 */
const monthEnd = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10);

export default function EntryPage({ H }: { H: Household }) {
  const { id } = useParams(), back = useBack('/daily'), [q] = useSearchParams();
  const old = id ? H.entries.find(e => e.id === id) : undefined;
  /* 開著的時候被家人刪掉，表單不要整個消失：打開那一刻的內容先留著，按存檔再說 */
  const [first] = useState(old);
  if (id && !first) return <div className="hh hhpage"><TitleBar title="修改" onBack={back} /><div className="empty"><p>{MSG_GONE}</p></div></div>;
  const today = localToday(), m = q.get('m');
  return <Form H={H} entry={first} date={m && m !== ymOf(today) && /^\d{4}-\d{2}$/.test(m) ? monthEnd(m) : today} from={m} view={viewOf(q.get('f'))} />;
}

function Form({ H, entry, date, from, view }: { H: Household; entry?: HEntry; date: string; from: string | null; view: View }) {
  const navigate = useNavigate(), back = useBack('/daily'), qc = useQueryClient(), { toast } = useToast();
  const [restored, setRestored] = useState(() => {
    const x = entry ? null : readDraft(H.me);
    return x && H.entries.some(e => e.id === x.newId) ? null : x;   // 其實存進去了，不是打到一半
  });
  const [d, setD] = useState<Draft>(() => (entry ? openDraft(entry, H.me) : restored ?? blank(H.me, date, view)));
  const [adding, setAddingRaw] = useState<Adding>(''), [item, setItem] = useState<NewItem>(EMPTY);
  const [removing, setRemoving] = useState(false), [sheet, setSheet] = useState(false);
  const [err, setErr] = useState(false), [sheetErr, setSheetErr] = useState(false);
  const [dup, setDup] = useState<Candidate | null>(null), [deleting, setDeleting] = useState(false);
  /* 說過是另一筆的，不再問 */
  const apart = useRef(new Set<string>());
  const gone = useRef(false), refund = (entry?.amount ?? 0) < 0 && d.kind === 'out';   // 正卡退款：打的是正的，存的是負的
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  const left = useRef(false), grid = useRef<HTMLDivElement>(null);
  const save = useSaveEntry(), del = useDeleteEntry(), addMember = useAddMember(), rmMember = useRemoveMember(), saveCat = useSaveCategory();
  const nearby = useNearby(d.date, !entry && d.kind === 'out');
  const [waiting, wait] = useAfterRead(nearby.isFetching, gone => void submit(true, gone)), root = useInert<HTMLDivElement>(waiting);

  /* 家人付的、也不是我記的，刪掉要由他來 */
  const mayDelete = entry && mayDeleteEntry(H, entry);
  const cats = categoriesOf(H.categories, d.kind);
  const catOf = (x: Draft): Category => categoriesOf(H.categories, x.kind).find(c => c.name === x.category)
    ?? { name: x.category || OTHER, emoji: x.emoji, scope: x.scope };
  const cat = catOf(d), scope = draftScope(d, H.me, cat.scope), amount = evaluate(d.expr), recents = recentTitles(H.entries, d);
  const setAdding = (a: Adding) => { setItem(EMPTY); setAddingRaw(a); setRemoving(false); };

  /* 打到一半離開、App 被關掉都還在 */
  useEffect(() => {
    if (!entry && !left.current) keepDraft(H.me, d.expr || d.title ? d : null);
  }, [d, entry, H.me]);

  /* 打開之後才讀到「上次那筆其實存好了」：沒動過就重新開始，動過就當成另一筆，不蓋掉存好的 */
  const sent = useRef(false), stored = !!restored && !sent.current && H.entries.some(e => e.id === d.newId);
  useEffect(() => {
    if (!stored) return;
    setRestored(null); setD(x => (x === restored ? blank(H.me, date, view) : { ...x, newId: crypto.randomUUID() }));
  }, [stored]); // eslint-disable-line react-hooks/exhaustive-deps

  /* 新記的帳在另一個月、另一邊，就切過去讓人看得到 */
  const leave = (ym?: string, to: View = view) => {
    left.current = true;
    const shown = from ?? ymOf(localToday());
    if (!entry && ym && (ym !== shown || to !== view)) navigate(homeUrl(ym, localToday(), to), { replace: true });
    else back();
  };
  const key = (k: string) => { setErr(false); setD(x => ({ ...x, expr: press(x.expr, k) })); };

  /* 電腦上可以直接用鍵盤打金額 */
  useEffect(() => {
    if (sheet || dup || deleting || waiting) return;
    const on = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.metaKey || ev.ctrlKey || (ev.target as HTMLElement).matches('input')) return;
      const k = DESKTOP[ev.key] ?? ev.key;
      if (/^([0-9.+×÷−]|del|AC)$/.test(k)) { ev.preventDefault(); key(k); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [sheet, dup, deleting, waiting]);

  /** 加入後直接選起來；同名的選原本那個，不會變兩個。回傳選好之後的內容，沒成功回 null */
  async function addIt(): Promise<Draft | null> {
    const name = item.name.trim(), emoji = item.emoji.trim();
    if (!name) { setItem({ ...item, error: true }); return null; }
    let next: Draft;
    try {
      if (adding === 'cat') {
        /* 拿掉的預設類別打同名就回來；新類別記住你加它時選的是家用還是個人 */
        const def = defaultOf(d.kind, name), old = cats.find(c => c.name === name), s = old?.scope ?? def?.scope ?? (d.scopeSet ? d.scope : cat.scope);
        if (!old) {
          await saveCat.mutateAsync({ kind: d.kind, name, emoji: emoji || def?.emoji || '', scope: s, hidden: false });
        }
        next = { ...d, category: name, auto: false, emoji: emoji || def?.emoji || '', ...(d.scopeSet ? {} : { scope: s }) };
      } else {
        const mid = H.members.find(m => m.name === name)?.id ?? await addMember.mutateAsync({ name, emoji });
        next = adding === 'payer' ? withPayer(d, H.me, mid) : mid === H.me || (d.mode === 'split' && d.who.includes(mid)) ? d : toggleWho(d, mid);
      }
    } catch (e) { toast(errorText(e)); return null; }
    setD(next); setAdding('');
    return next;
  }
  async function hideCat(c: Category) {
    try {
      await saveCat.mutateAsync({ kind: d.kind, name: c.name, emoji: c.emoji, scope: c.scope, hidden: true });
      if (d.category === c.name) setD({ ...d, category: OTHER, auto: true });
    } catch (e) { toast(errorText(e)); }
  }
  async function removeMember(id: string) {
    try { await rmMember.mutateAsync(id); } catch (e) { toast(errorText(e, { settled: MSG_MEMBER_USED })); }
  }

  /** read：別處的帳已經等過了；quit：等的時候離開了，沒有地方問，照存 */
  async function submit(read = false, quit = false) {
    if (save.isPending || waiting && !read) return;
    let x = d;
    if (adding && item.name.trim()) { const n = await addIt(); if (!n) return; x = n; }   // 打了名字忘了按加入，也算數
    if (amount <= 0) { setErr(true); return; }
    const side = draftScope(x, H.me, catOf(x).scope);
    if (x.kind === 'out' && (needsWho(x, H.me) || isOver(x, H.me, amount))) { setSheetErr(true); setSheet(true); return; }
    const c = catOf(x), title = x.title.trim() || x.category || OTHER;
    if (!entry && !quit && x.kind === 'out') {
      if (!read && !gone.current && nearby.isFetching) { setDup(null); wait(); return; }
      const mine = H.entries.filter(e => e.kind === 'out' && e.id !== x.newId).map(e => ({ id: e.id, date: e.entry_date, twd: e.amount, foreign: false, what: e.title, where: '日常', by: memberOf(H, e.payer_member_id).name, payerId: e.payer_member_id }))
        .filter(e => e.payerId === x.payer);   // 都在日常，誰付的一定分得出來
      const by = { person: nearby.data?.persons[x.payer] ?? null, name: memberOf(H, x.payer).name, me: x.payer === H.me };
      const hit = findDuplicate(amount, x.date, [...maybeSame(by, nearby.data?.list ?? []), ...mine].filter(c => !apart.current.has(c.id!)));
      if (hit) { setDup(hit); return; }
    }
    setDup(null); sent.current = true;
    try {
      await save.mutateAsync({ d: { ...x, scope: side }, me: H.me, amount: refund ? -amount : amount, title, emoji: c.emoji });
      if (readDraft(H.me)?.newId === x.newId) keepDraft(H.me, null);
      if (gone.current) return;   // 已經離開了，不能再多退一頁
      left.current = true; leave(ymOf(x.date), view === 'all' || x.kind === 'in' ? 'all' : side);
      if (x.settled && amount !== Math.abs(entry?.amount ?? 0)) toast(MSG_SETTLED_EDIT);
    } catch (e) {
      if (codeOf(e) !== 'changed') { toast(errorText(e)); return; }
      /* 家人剛改過：先說一聲，再按一次才蓋掉 */
      await qc.refetchQueries({ queryKey: ['household'] });
      const now = qc.getQueryData<Household>(['household'])?.entries.find(y => y.id === (x.id ?? x.newId));
      setD(y => ({ ...y, updatedAt: now?.updated_at ?? y.updatedAt }));
      toast(now ? MSG_CHANGED_ENTRY : MSG_GONE);
    }
  }
  async function remove() {
    try { await del.mutateAsync(entry!.id); leave(); } catch (e) { setDeleting(false); toast(errorText(e)); }
  }
  async function closeSheet() {
    let x = d;
    if (adding && item.name.trim()) { const n = await addIt(); if (!n) return; x = n; }
    if (needsWho(x, H.me) || isOver(x, H.me, amount)) { setSheetErr(true); return; }
    setAdding(''); setSheetErr(false); setSheet(false);
  }
  const pick = (c: Category) => { setD({ ...d, category: c.name, emoji: c.emoji, auto: false }); };
  const move = (n: number) => setD({ ...d, date: new Date(Date.parse(d.date) + n * 86_400_000).toISOString().slice(0, 10) });
  const toggleAdd = () => { setAdding(adding === 'cat' ? '' : 'cat'); if (grid.current) grid.current.scrollTop = 0; };

  const text = pretty(d.expr), many = tokens(d.expr).length > 1;
  return (
    <div className="hh hhpage rec" ref={root}>
      <div className="shd">
        <Seg options={KINDS} value={d.kind} onChange={(k: Kind) => { if (k !== d.kind) { setD({ ...d, kind: k, category: OTHER, emoji: '', auto: true, scope: view === 'all' ? d.scope : view, scopeSet: view !== 'all' }); setAdding(''); } }} />
        <button className="ic2" aria-label="關閉" onClick={() => leave()}><Icon name="close" size={20} /></button>
      </div>
      {restored && (
        <div className="restored"><span>這是你上次打到一半的</span>
          <button className="clearbtn" onClick={() => { setRestored(null); setD(blank(H.me, date, view)); }}>清掉重記</button></div>
      )}
      <div className="cgwrap" ref={grid}>
        <div className="cg">
          {adding === 'cat' && <div className="wide"><AddPanel value={item} onChange={setItem} onAdd={() => void addIt()} busy={saveCat.isPending} label="類別名稱" placeholder="例如：寵物" /></div>}
          {!removing && (
            <button className="new" aria-expanded={adding === 'cat'} onClick={toggleAdd}><span className="e"><Icon name={adding === 'cat' ? 'close' : 'add'} size={22} /></span><span className="n">{adding === 'cat' ? '收起來' : '新增類別'}</span></button>
          )}
          {cats.filter(c => !removing || c.name !== OTHER).map(c => (
            <button key={c.name} className={removing ? 'rm' : d.category === c.name ? 'on' : undefined} aria-pressed={removing ? undefined : d.category === c.name}
              aria-label={removing ? `拿掉${c.name}` : undefined} onClick={() => (removing ? void hideCat(c) : pick(c))}>
              <span className="e"><CatIcon emoji={c.emoji} name={c.name} /></span><span className="n">{c.name}</span>{removing && <Icon name="close" size={14} />}
            </button>
          ))}
        </div>
        <div className="cgfoot">
          <button onClick={() => { setAdding(''); setRemoving(!removing); }}>{removing ? '好了' : '拿掉用不到的類別'}</button>
          {mayDelete && !removing && <button className="danger" onClick={() => setDeleting(true)}>刪除這筆</button>}
        </div>
      </div>
      <div className="dock">
        <div className="amtbar">
          <span className="ic"><CatIcon emoji={cat.emoji} name={cat.name} /></span>
          <input type="text" autoComplete="off" maxLength={100} aria-label="名稱" placeholder={cat.name === OTHER ? '名稱，可不填' : cat.name}
            value={d.title} onChange={e => setD({ ...d, title: e.target.value })} />
          <div className={`x${d.expr ? '' : ' no'}`} role="status" aria-label="金額">
            <b className={text.length > 18 ? 'xs' : text.length > 9 ? 'sm' : undefined}>{refund ? '−' : ''}{many ? '' : '$ '}{text}</b>{many && <small>＝ {twd(amount)}</small>}
          </div>
        </div>
        {err && amount <= 0 && <Warn>先填金額</Warn>}
        <div className="recrow">
          {d.kind === 'out' && (
            <div className="scope" role="group" aria-label="家用還是個人">
              {(['home', 'personal'] as const).map(s => <Chip key={s} on={scope === s} onClick={() => setD({ ...d, scope: s, scopeSet: true })}>{SCOPE[s]}</Chip>)}
            </div>
          )}
          <div className="recents scrollbar-hide">
            {recents.map(e => <Chip key={e.id} on={d.title === e.title} onClick={() => setD({ ...d, title: e.title, auto: false,
              ...(cats.some(c => c.name === e.category) ? { category: e.category!, emoji: e.category_emoji } : {}) })}>{e.title}</Chip>)}
            {!recents.length && <span className="hint">記過的名稱會出現在這裡，點一下就填好</span>}
          </div>
        </div>
        <div className="meta">
          <div className="dt">
            <button aria-label="前一天" onClick={() => move(-1)}><Icon name="back" size={16} /></button>
            <label><span className="tnum">{day(d.date)}</span><input type="date" aria-label="記在哪一天" value={d.date} onChange={e => e.target.value && setD({ ...d, date: e.target.value })} /></label>
            <button aria-label="後一天" onClick={() => move(1)}><Icon name="next" size={16} /></button>
          </div>
          {/* 個人又是自己付、自己出的，不用問誰付的 */}
          {d.kind === 'out' && (scope === 'home' || !isSolo(d, H.me)) && (
            <button className="wh" onClick={() => { setSheetErr(false); setAdding(''); setSheet(true); }}><Face H={H} id={d.payer} size={20} /><span className="w">{whoText(d, H)}</span><Icon name="down" size={16} /></button>
          )}
        </div>
        <div className="keys">
          {KEYS.map(k => k === 'ok' ? <button key={k} className="ok" disabled={save.isPending || waiting} onClick={() => void submit()}>{save.isPending || waiting ? '存檔中…' : '記下來'}</button>
            : <button key={k} className={/[\d.]/.test(k) ? undefined : 'op'} aria-label={KEY_ICON[k]?.[1]} onClick={() => key(k)}>{KEY_ICON[k] ? <Icon name={KEY_ICON[k][0]} size={20} /> : k}</button>)}
        </div>
      </div>

      {sheet && <ShareSheet H={H} d={d} amount={amount} set={x => setD(x)} onDone={() => void closeSheet()} error={sheetErr} adding={adding} setAdding={setAdding}
        item={item} setItem={setItem} onAdd={() => void addIt()} busy={addMember.isPending || rmMember.isPending} onRemoveMember={id => void removeMember(id)} />}
      {dup && (
        <Dialog label={DUP_T}>
          <p className="dlgt">{DUP_T}</p>
          <p className="dlgs">{dupText(dup)}</p>
          <div className="dlgrow">
            <button className="btn gh" onClick={() => { apart.current.add(dup.id!); void submit(); }}>{DUP_APART}</button>
            <button className="btn" onClick={() => { left.current = true; keepDraft(H.me, null); leave(); }}>{DUP_SAME}</button>
          </div>
        </Dialog>
      )}
      {deleting && (
        <Dialog label="刪掉這一筆？">
          <p className="dlgt">刪掉這一筆？</p>
          <p className="dlgs">{(entry?.household_shares.length ?? 0) > 1 ? '跟這筆有關的家人那邊也會一起拿掉。' : '這筆不會再算進你付的錢。'}</p>
          <div className="dlgrow">
            <button className="btn qt" onClick={() => setDeleting(false)}>算了</button>
            <button className="btn dg" disabled={del.isPending} onClick={() => void remove()}>{del.isPending ? '刪除中…' : '刪掉'}</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function whoText(d: Draft, H: Household): string {
  const n = (id: string) => spaced(memberOf(H, id).name), pre = d.payer === H.me ? '' : `${n(d.payer).trimStart()}付，`;
  if (d.mode === 'self') return '自己出';
  if (d.mode === 'lend') return d.payer !== H.me ? `${n(d.payer)}先付`.trimStart() : `幫${d.who.length ? n(d.who[0]) : '家人'}付`;
  return pre + (d.who.length ? `${d.who.length + 1} 人${hasFix(d, H.me) ? '各自出' : '分'}` : '一起分');
}
