import { useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { ArrowLeft, ChevronRight, FileText, Folder, FolderOpen, FolderPlus, Pencil, Search, Trash2, Upload, X } from 'lucide-react'
import { supabase, ALLOWED_TYPES } from '../../lib/supabase'
import type { FileRow, MaterialFolder, Subject } from '../../lib/database.types'
import { sizeLabel, useT } from './data'

const ACCEPT = Object.keys(ALLOWED_TYPES).map((e) => `.${e}`).join(',')
const MIME = 'application/x-axiom-library'

type Payload = { files: string[]; folders: string[] }

const WORDS = {
  en: {
    newFolder: 'Add chapter', folderName: 'Chapter name, e.g. Chapter 1', create: 'Create', cancel: 'Cancel', rename: 'Rename', save: 'Save', remove: 'Delete',
    back: (n: string) => `Back to ${n}`, search: 'Search in this folder', upload: 'Upload', moveTo: 'Move to…', selected: 'selected', clear: 'Clear',
    empty: 'This folder is empty. Drop files here, or add a chapter.', drop: 'Drop to upload here',
    files: 'files', folders: 'folders', dragHint: 'Drag files or folders onto a folder to move them.',
    confirmFolder: (n: string) => `Delete the folder "${n}"? Its files move up one level.`,
    confirmFiles: (n: number) => `Delete ${n} file(s) permanently?`,
    errName: 'A folder with this name already exists here.', errMove: 'Could not move. Try again.', errFolder: 'Could not save the folder. Try again.',
    tree: 'Folders',
  },
  ar: {
    newFolder: 'إضافة شابتر', folderName: 'اسم الشابتر، مثلاً شابتر 1', create: 'إنشاء', cancel: 'إلغاء', rename: 'تغيير الاسم', save: 'حفظ', remove: 'حذف',
    back: (n: string) => `رجوع إلى ${n}`, search: 'دوّر في المجلد ده', upload: 'ارفع ملف', moveTo: 'انقل إلى…', selected: 'محدد', clear: 'إلغاء التحديد',
    empty: 'المجلد فاضي. اسحب ملفات هنا، أو أضف شابتر.', drop: 'سيب الملفات هنا لرفعها',
    files: 'ملف', folders: 'مجلد', dragHint: 'اسحب الملفات أو المجلدات وسيبها على مجلد لنقلها.',
    confirmFolder: (n: string) => `تمسح المجلد "${n}"؟ ملفاته هتطلع مستوى لفوق.`,
    confirmFiles: (n: number) => `تمسح ${n} ملف نهائيًا؟`,
    errName: 'فيه مجلد بنفس الاسم هنا بالفعل.', errMove: 'ماقدرتش أنقل. جرّب تاني.', errFolder: 'ماقدرتش أحفظ المجلد. جرّب تاني.',
    tree: 'المجلدات',
  },
}

type Props = {
  subject: Subject
  files: FileRow[]
  folders: MaterialFolder[]
  upload: (files: FileList | null, folderId?: string | null) => Promise<void>
  onDelete: (id: string, path: string) => void
  reload: () => Promise<void>
}

/** A subject's own library: folders in folders, drag and drop to move, a tree on wide screens. */
export default function LibraryManager({ subject, files, folders, upload, onDelete, reload }: Props) {
  const { s, lang } = useT()
  const w = WORDS[lang]
  const [folderId, setFolderId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [hot, setHot] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const byId = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders])
  const childrenOf = (parent: string | null) => folders.filter((f) => f.parent_id === parent)
  const current = folderId ? byId.get(folderId) ?? null : null
  const subFolders = childrenOf(folderId)
  const q = search.trim().toLowerCase()
  const shownFiles = files.filter((f) => f.folder_id === folderId && (!q || f.original_name.toLowerCase().includes(q)))

  const crumbs: MaterialFolder[] = []
  for (let c = current; c; c = c.parent_id ? byId.get(c.parent_id) ?? null : null) crumbs.unshift(c)

  const pathOf = (id: string) => {
    const parts: string[] = []
    for (let c = byId.get(id); c; c = c.parent_id ? byId.get(c.parent_id) : undefined) parts.unshift(c.name)
    return parts.join(' / ')
  }
  const countIn = (id: string | null) => ({ files: files.filter((f) => f.folder_id === id).length, folders: childrenOf(id).length })
  // True when `target` is `ancestor` itself or sits somewhere below it.
  const isInside = (target: string | null, ancestor: string) => {
    for (let c = target; c; c = byId.get(c)?.parent_id ?? null) if (c === ancestor) return true
    return false
  }

  const go = (id: string | null) => {
    setFolderId(id); setPicked(new Set()); setSearch(''); setRenaming(null); setCreating(false); setError(null)
    if (id) setOpen((o) => { const n = new Set(o); for (let c = byId.get(id)?.parent_id; c; c = byId.get(c)?.parent_id) n.add(c); return n })
  }

  const createFolder = async () => {
    const name = newName.trim()
    if (!name || name.length > 80) return
    const { error: e } = await supabase.from('material_folders').insert({ student_id: subject.student_id, subject_id: subject.id, parent_id: folderId, name })
    if (e) { setError(e.code === '23505' ? w.errName : w.errFolder); return }
    setNewName(''); setCreating(false); setError(null)
    if (folderId) setOpen((o) => new Set(o).add(folderId))
    await reload()
  }

  const saveRename = async (id: string) => {
    const name = renameValue.trim()
    if (!name || name.length > 80) return
    if (name !== byId.get(id)?.name) {
      const { error: e } = await supabase.from('material_folders').update({ name, updated_at: new Date().toISOString() }).eq('id', id)
      if (e) { setError(e.code === '23505' ? w.errName : w.errFolder); return }
    }
    setRenaming(null); setError(null)
    await reload()
  }

  const removeFolder = async (f: MaterialFolder) => {
    if (!window.confirm(w.confirmFolder(f.name))) return
    await supabase.from('material_folders').delete().eq('id', f.id)
    if (folderId && isInside(folderId, f.id)) setFolderId(f.parent_id)
    await reload()
  }

  const removePicked = () => {
    const list = files.filter((f) => picked.has(f.id))
    if (!list.length || !window.confirm(w.confirmFiles(list.length))) return
    list.forEach((f) => onDelete(f.id, f.storage_path))
    setPicked(new Set())
  }

  const move = async (payload: Payload, target: string | null) => {
    setError(null)
    let failed = false
    if (payload.files.length) {
      const { error: e } = await supabase.rpc('move_material_files', { p_files: payload.files, p_folder: target })
      if (e) failed = true
    }
    for (const id of payload.folders) {
      const f = byId.get(id)
      if (!f || f.parent_id === target || isInside(target, id)) continue
      const { error: e } = await supabase.from('material_folders').update({ parent_id: target }).eq('id', id)
      if (e) { failed = true; if (e.code === '23505') { setError(w.errName); await reload(); return } }
    }
    if (failed) setError(w.errMove)
    setPicked(new Set())
    await reload()
  }

  const startDrag = (e: DragEvent, payload: Payload) => {
    e.dataTransfer.setData(MIME, JSON.stringify(payload))
    e.dataTransfer.effectAllowed = 'move'
  }
  const dragFile = (e: DragEvent, id: string) => startDrag(e, { files: picked.has(id) ? [...picked] : [id], folders: [] })
  const dragFolder = (e: DragEvent, id: string) => startDrag(e, { files: [], folders: [id] })

  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(MIME) || e.dataTransfer.types.includes('Files')
  const drop = (key: string, target: string | null) => ({
    onDragOver: (e: DragEvent) => { if (!accepts(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = e.dataTransfer.types.includes(MIME) ? 'move' : 'copy'; setHot(key) },
    onDragLeave: () => setHot((h) => (h === key ? null : h)),
    onDrop: (e: DragEvent) => {
      e.preventDefault(); e.stopPropagation(); setHot(null)
      const raw = e.dataTransfer.getData(MIME)
      if (raw) { try { void move(JSON.parse(raw) as Payload, target) } catch { /* ignore a foreign payload */ } return }
      if (e.dataTransfer.files.length) void upload(e.dataTransfer.files, target).then(() => reload())
    },
  })
  const hotCls = (key: string) => (hot === key ? ' hot' : '')

  const togglePick = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const toggleOpen = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n })

  const renderTree = (parent: string | null, depth: number): ReactNode =>
    childrenOf(parent).map((f) => {
      const kids = childrenOf(f.id).length > 0
      const expanded = open.has(f.id)
      return (
        <li key={f.id}>
          <div className={`lib-node${folderId === f.id ? ' on' : ''}${hotCls(`t:${f.id}`)}`} style={{ paddingInlineStart: 6 + depth * 14 }}
            draggable onDragStart={(e) => dragFolder(e, f.id)} {...drop(`t:${f.id}`, f.id)}>
            <button type="button" className="lib-twist" aria-label={f.name} aria-expanded={kids ? expanded : undefined} disabled={!kids} onClick={() => toggleOpen(f.id)}>
              {kids && <ChevronRight size={13} className={expanded ? 'down' : ''} aria-hidden />}
            </button>
            <button type="button" className="lib-node-main" onClick={() => go(f.id)}>
              {folderId === f.id ? <FolderOpen size={15} aria-hidden /> : <Folder size={15} aria-hidden />}<span dir="auto">{f.name}</span>
            </button>
          </div>
          {kids && expanded && <ul>{renderTree(f.id, depth + 1)}</ul>}
        </li>
      )
    })

  const allTargets = folders.map((f) => ({ id: f.id, label: pathOf(f.id) })).sort((a, b) => a.label.localeCompare(b.label))
  const here = countIn(folderId)

  return (
    <div className="lib">
      <aside className="lib-tree" aria-label={w.tree}>
        <div className={`lib-node root${folderId === null ? ' on' : ''}${hotCls('t:root')}`} {...drop('t:root', null)}>
          <button type="button" className="lib-node-main" onClick={() => go(null)}><FolderOpen size={15} aria-hidden /><span dir="auto">{subject.title}</span></button>
        </div>
        <ul>{renderTree(null, 0)}</ul>
      </aside>

      <div className={`lib-main${hotCls('main')}`} {...drop('main', folderId)}>
        <nav className="lib-crumbs" aria-label="breadcrumb">
          <button type="button" className={`lib-crumb${hotCls('c:root')}`} onClick={() => go(null)} {...drop('c:root', null)} dir="auto">{subject.title}</button>
          {crumbs.map((c) => (
            <span key={c.id} className="lib-crumb-wrap"><ChevronRight size={13} className="sep" aria-hidden />
              <button type="button" className={`lib-crumb${c.id === folderId ? ' last' : ''}${hotCls(`c:${c.id}`)}`} onClick={() => go(c.id)} {...drop(`c:${c.id}`, c.id)} dir="auto">{c.name}</button>
            </span>
          ))}
        </nav>

        <div className="lib-bar">
          <label className="lib-search"><Search size={15} aria-hidden /><input aria-label={w.search} placeholder={w.search} value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          <button type="button" className="btn sm" onClick={() => { setCreating(true); setError(null) }}><FolderPlus size={14} aria-hidden /> {w.newFolder}</button>
          <button type="button" className="btn sm" onClick={() => input.current?.click()}><Upload size={14} aria-hidden /> {w.upload}</button>
          <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { void upload(e.target.files, folderId).then(() => reload()); e.target.value = '' }} />
        </div>

        {creating && (
          <form className="lib-inline" onSubmit={(e) => { e.preventDefault(); void createFolder() }}>
            <FolderPlus size={16} aria-hidden />
            <input autoFocus aria-label={w.folderName} placeholder={w.folderName} maxLength={80} value={newName} onChange={(e) => setNewName(e.target.value)} />
            <button className="btn sm" type="submit" disabled={!newName.trim()}>{w.create}</button>
            <button className="btn sm ghost" type="button" onClick={() => { setCreating(false); setNewName('') }}>{w.cancel}</button>
          </form>
        )}

        {picked.size > 0 && (
          <div className="lib-select" role="status">
            <b>{picked.size} {w.selected}</b>
            <select aria-label={w.moveTo} value="" onChange={(e) => { const v = e.target.value; if (v) void move({ files: [...picked], folders: [] }, v === '__root' ? null : v) }}>
              <option value="">{w.moveTo}</option>
              {folderId !== null && <option value="__root">{subject.title}</option>}
              {allTargets.filter((t) => t.id !== folderId).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
            <button type="button" className="btn sm ghost" onClick={removePicked}><Trash2 size={14} aria-hidden /> {w.remove}</button>
            <button type="button" className="btn sm ghost" onClick={() => setPicked(new Set())}><X size={14} aria-hidden /> {w.clear}</button>
          </div>
        )}

        {error && <p className="lib-error" role="alert">{error}</p>}

        <ul className="lib-list">
          {current && (
            <li className={`lib-row up${hotCls('up')}`} {...drop('up', current.parent_id)}>
              <button type="button" className="lib-row-main" onClick={() => go(current.parent_id)}><ArrowLeft size={17} aria-hidden className="flip" /><b dir="auto">{w.back(current.parent_id ? byId.get(current.parent_id)?.name ?? subject.title : subject.title)}</b></button>
            </li>
          )}
          {subFolders.map((f) => {
            const n = countIn(f.id)
            return (
              <li key={f.id} className={`lib-row folder${hotCls(`f:${f.id}`)}`} draggable={renaming !== f.id} onDragStart={(e) => dragFolder(e, f.id)} {...drop(`f:${f.id}`, f.id)}>
                {renaming === f.id ? (
                  <form className="lib-inline grow" onSubmit={(e) => { e.preventDefault(); void saveRename(f.id) }}>
                    <Folder size={17} aria-hidden />
                    <input autoFocus aria-label={w.rename} maxLength={80} value={renameValue} onChange={(e) => setRenameValue(e.target.value)} />
                    <button className="btn sm" type="submit" disabled={!renameValue.trim()}>{w.save}</button>
                    <button className="btn sm ghost" type="button" onClick={() => setRenaming(null)}>{w.cancel}</button>
                  </form>
                ) : (
                  <>
                    <button type="button" className="lib-row-main" onClick={() => go(f.id)}>
                      <Folder size={17} aria-hidden /><b dir="auto">{f.name}</b>
                      <small>{n.files} {w.files}{n.folders > 0 ? ` · ${n.folders} ${w.folders}` : ''}</small>
                    </button>
                    <button type="button" className="icon" aria-label={w.rename} title={w.rename} onClick={() => { setRenaming(f.id); setRenameValue(f.name) }}><Pencil size={15} /></button>
                    <button type="button" className="icon" aria-label={w.remove} title={w.remove} onClick={() => void removeFolder(f)}><Trash2 size={15} /></button>
                  </>
                )}
              </li>
            )
          })}
          {shownFiles.map((f) => (
            <li key={f.id} className={`lib-row file${picked.has(f.id) ? ' picked' : ''}`} draggable onDragStart={(e) => dragFile(e, f.id)}>
              <input type="checkbox" aria-label={f.original_name} checked={picked.has(f.id)} onChange={() => togglePick(f.id)} />
              <FileText size={17} aria-hidden />
              <div className="grow"><b className="truncate" dir="auto">{f.original_name}</b><small>{sizeLabel(f.size)}</small></div>
              <button type="button" className="icon" aria-label={s.delete} title={s.delete} onClick={() => onDelete(f.id, f.storage_path)}><Trash2 size={15} /></button>
            </li>
          ))}
          {!creating && <li className="lib-row add"><button type="button" className="lib-row-main" onClick={() => { setCreating(true); setError(null) }}><FolderPlus size={17} aria-hidden /><b>{w.newFolder}</b></button></li>}
        </ul>

        {here.files === 0 && here.folders === 0 && !q && <p className="lib-empty" onClick={() => input.current?.click()}>{w.empty}</p>}
        {(here.files > 0 || here.folders > 0) && <p className="lib-hint">{w.dragHint}</p>}
        {hot === 'main' && <div className="lib-drop" aria-hidden>{w.drop}</div>}
      </div>
    </div>
  )
}
