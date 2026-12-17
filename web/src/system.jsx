// Controles propios del sistema: reemplazan alertas, confirmaciones, listas, calendarios y validaciones del navegador.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronLeft, ChevronRight, CalendarDays, TriangleAlert, CircleHelp, Check } from 'lucide-react'

/* ---------- Avisos y confirmaciones ---------- */
// Función que enseña un aviso o confirmación; la reemplaza SystemHost al montarse.
let show = () => {}
// Aviso propio (reemplaza a alert). Devuelve una promesa que se cumple al cerrarlo.
export const notify = message => new Promise(done => show({ message, done }))
// Confirmación propia (reemplaza a confirm). Devuelve true si el usuario acepta.
export const confirmDialog = (message, accept = 'Aceptar') => new Promise(done => show({ message, accept, ask: true, done }))

// Mensaje en español para un campo inválido (en vez del texto del navegador).
const reason = el => {
  const v = el.validity
  if (v.valueMissing) return el.type === 'checkbox' ? 'Marque esta casilla' : 'Complete este campo'
  if (v.tooShort) return `Escriba al menos ${el.minLength} caracteres`
  if (v.rangeUnderflow) return `El valor mínimo es ${el.min}`
  if (v.rangeOverflow) return `El valor máximo es ${el.max}`
  return 'Revise el valor ingresado'
}

// Se monta una vez en la raíz: dibuja los avisos, confirmaciones y los mensajes de validación de formularios.
export function SystemHost() {
  const [queue, setQueue] = useState([])
  const [hint, setHint] = useState(null)
  const current = queue[0]
  show = item => setQueue(q => [...q, item])
  const close = value => { current.done(value); setQueue(q => q.slice(1)) }

  // Mensajes de campos obligatorios dibujados por el sistema.
  useEffect(() => {
    let shown = false, timer
    const invalid = e => {
      e.preventDefault()
      if (shown) return
      shown = true
      setTimeout(() => { shown = false })
      const el = e.target
      const anchor = el.classList.contains('validator') ? el.parentElement : el
      anchor.scrollIntoView({ block: 'nearest' })
      if (!el.classList.contains('validator')) el.focus()
      else anchor.querySelector('button, input:not(.validator)')?.focus()
      const r = anchor.getBoundingClientRect()
      setHint({ top: r.bottom + 6, left: r.left, text: reason(el) })
      clearTimeout(timer)
      timer = setTimeout(() => setHint(null), 3500)
    }
    const hide = () => setHint(null)
    document.addEventListener('invalid', invalid, true)
    document.addEventListener('input', hide, true)
    document.addEventListener('pointerdown', hide, true)
    addEventListener('hashchange', hide)
    return () => {
      document.removeEventListener('invalid', invalid, true)
      document.removeEventListener('input', hide, true)
      document.removeEventListener('pointerdown', hide, true)
      removeEventListener('hashchange', hide)
    }
  }, [])

  return <>
    {hint && <div className="hint-bubble" role="alert" style={{ top: hint.top, left: hint.left }}><TriangleAlert size={15} /> {hint.text}</div>}
    {current && <div className="overlay dialog-overlay" onKeyDown={e => e.key === 'Escape' && close(false)}>
      <div className="dialog" role="alertdialog" aria-modal="true" key={queue.length}>
        <i className={current.ask ? 'ask' : 'warn'}>{current.ask ? <CircleHelp size={26} /> : <TriangleAlert size={26} />}</i>
        <p>{current.message}</p>
        <div className="row">
          {current.ask && <button type="button" className="ghost" onClick={() => close(false)}>Cancelar</button>}
          <button type="button" autoFocus onClick={() => close(true)}>{current.accept || 'Entendido'}</button>
        </div>
      </div>
    </div>}
  </>
}

/* ---------- Panel flotante junto a un control ---------- */
// Globo anclado a un elemento (lo usan las listas y el calendario); se reubica para no salirse de la pantalla.
function Popover({ anchor, onClose, children, className }) {
  const ref = useRef()
  const [style, setStyle] = useState({ visibility: 'hidden' })
  useLayoutEffect(() => {
    const a = anchor.current.getBoundingClientRect()
    const height = ref.current.offsetHeight, width = Math.max(a.width, ref.current.offsetWidth)
    const above = a.bottom + height + 8 > innerHeight && a.top > height + 8
    setStyle({ top: above ? a.top - height - 4 : a.bottom + 4, left: Math.max(8, Math.min(a.left, innerWidth - width - 8)), minWidth: a.width })
  }, [])
  useEffect(() => {
    const outside = e => !ref.current.contains(e.target) && !anchor.current.contains(e.target) && onClose()
    const scrolled = e => !ref.current.contains(e.target) && onClose()
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('scroll', scrolled, true)
    addEventListener('resize', onClose)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('scroll', scrolled, true)
      removeEventListener('resize', onClose)
    }
  })
  return createPortal(<div ref={ref} className={'popover ' + className} style={style}
    onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); anchor.current.querySelector('button, input')?.focus() } }}>{children}</div>, document.body)
}

// Campo oculto para que el formulario exija un valor.
// Input oculto que hace obligatorio un campo propio (lista o fecha) en la validación del formulario.
const Required = ({ value }) => <input className="validator" tabIndex={-1} aria-hidden="true" required value={value ?? ''} onChange={() => {}} />

/* ---------- Lista desplegable ---------- */
// Lista desplegable propia con búsqueda (si hay más de 7 opciones), teclado y opción para vaciar.
export function Select({ value, onChange, options, placeholder = '—', required, clearable = true, disabled, label }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [index, setIndex] = useState(0)
  const box = useRef(), list = useRef()
  const items = options.map(o => ({ id: String(o.id ?? o), text: String(o.text ?? o) }))
  const selected = items.find(o => o.id === String(value ?? ''))
  const all = clearable ? [{ id: '', text: placeholder }, ...items] : items
  const search = items.length > 7
  const visible = text ? items.filter(o => o.text.toLowerCase().includes(text.toLowerCase())) : all

  const toggle = () => { setText(''); setIndex(Math.max(0, all.findIndex(o => o.id === String(value ?? '')))); setOpen(!open) }
  const pick = o => { onChange(o.id); setOpen(false); box.current.querySelector('button').focus() }
  const keys = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setIndex(i => Math.min(visible.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1))))
    } else if (e.key === 'Enter') { e.preventDefault(); if (visible[index]) pick(visible[index]) }
    else if (e.key === 'Tab') setOpen(false)
  }
  useEffect(() => { list.current?.children[index]?.scrollIntoView({ block: 'nearest' }) }, [index, open])

  return <span className="select" ref={box}>
    <button type="button" className="control" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={label}
      onClick={toggle} onKeyDown={e => { if (!open && e.key === 'ArrowDown') { e.preventDefault(); toggle() } else if (open) keys(e) }}>
      <span className={selected ? '' : 'muted'}>{selected?.text ?? placeholder}</span><ChevronDown size={15} />
    </button>
    {required && <Required value={selected?.id} />}
    {open && <Popover anchor={box} onClose={() => setOpen(false)} className="options">
      {search && <input autoFocus autoComplete="off" placeholder="Buscar…" value={text} onKeyDown={keys} onChange={e => { setText(e.target.value); setIndex(0) }} />}
      <div role="listbox" ref={list}>
        {visible.map((o, i) => <button type="button" role="option" aria-selected={o.id === selected?.id} key={o.id}
          className={i === index ? 'on' : ''} onMouseEnter={() => setIndex(i)} onClick={() => pick(o)}>
          <span>{o.text}</span>{o.id === selected?.id && <Check size={14} />}
        </button>)}
        {!visible.length && <p className="muted">Sin resultados</p>}
      </div>
    </Popover>}
  </span>
}

/* ---------- Fecha y calendario ---------- */
// Nombres de los meses para el calendario.
const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
// Rellena con cero a la izquierda (5 -> 05).
const pad = n => String(n).padStart(2, '0')
// Arma una fecha ISO AAAA-MM-DD.
const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`
// Fecha ISO a texto dd-mm-aaaa.
const toText = v => v ? v.slice(0, 10).split('-').reverse().join('-') : ''
// Acepta d-m-aaaa o d/m/aaaa; devuelve null si la fecha no existe.
// Lee una fecha escrita dd-mm-aaaa (o con / o .) y la valida.
function parse(text) {
  const m = text.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  if (!m) return null
  const [d, month, y] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])]
  const date = new Date(y, month, d)
  return date.getMonth() === month && date.getDate() === d && y > 1900 ? iso(y, month, d) : null
}

// Calendario desplegable: días, meses y años.
function Calendar({ value, onPick }) {
  const now = new Date()
  const base = value ? new Date(value.slice(0, 10) + 'T00:00:00') : now
  const [at, setAt] = useState({ y: base.getFullYear(), m: base.getMonth() })
  const [mode, setMode] = useState('days')
  const move = step => setAt(({ y, m }) => {
    if (mode === 'years') return { y: y + step * 12, m }
    if (mode === 'months') return { y: y + step, m }
    const d = new Date(y, m + step, 1)
    return { y: d.getFullYear(), m: d.getMonth() }
  })
  const offset = (new Date(at.y, at.m, 1).getDay() + 6) % 7
  const days = new Date(at.y, at.m + 1, 0).getDate()
  const today = iso(now.getFullYear(), now.getMonth(), now.getDate())
  const first = at.y - at.y % 12

  return <>
    <header>
      <button type="button" aria-label="Anterior" onClick={() => move(-1)}><ChevronLeft size={16} /></button>
      <div>
        {mode === 'days' && <button type="button" onClick={() => setMode('months')}>{MONTHS[at.m]}</button>}
        <button type="button" onClick={() => setMode('years')}>{mode === 'years' ? `${first} – ${first + 11}` : at.y}</button>
      </div>
      <button type="button" aria-label="Siguiente" onClick={() => move(1)}><ChevronRight size={16} /></button>
    </header>
    {mode === 'days' && <div className="days">
      {['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'].map(d => <small key={d}>{d}</small>)}
      {Array.from({ length: offset }, (_, i) => <span key={'x' + i} />)}
      {Array.from({ length: days }, (_, i) => {
        const day = iso(at.y, at.m, i + 1)
        return <button type="button" key={day} className={(day === value?.slice(0, 10) ? 'on ' : '') + (day === today ? 'today' : '')} onClick={() => onPick(day)}>{i + 1}</button>
      })}
    </div>}
    {mode === 'months' && <div className="cells">{MONTHS.map((n, i) =>
      <button type="button" key={n} className={i === at.m ? 'on' : ''} onClick={() => { setAt({ ...at, m: i }); setMode('days') }}>{n.slice(0, 3)}</button>)}</div>}
    {mode === 'years' && <div className="cells">{Array.from({ length: 12 }, (_, i) => first + i).map(y =>
      <button type="button" key={y} className={y === at.y ? 'on' : ''} onClick={() => { setAt({ ...at, y }); setMode('months') }}>{y}</button>)}</div>}
    <footer>
      <button type="button" onClick={() => onPick(today)}>Hoy</button>
      <button type="button" onClick={() => onPick('')}>Limpiar</button>
    </footer>
  </>
}

// Campo de fecha: se escribe o se elige en el calendario; entrega la fecha ISO.
export function DateInput({ value, onChange, required, disabled, label }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(toText(value))
  const box = useRef()
  useEffect(() => setText(toText(value)), [value])
  const commit = () => {
    if (!text.trim()) return value && onChange('')
    const parsed = parse(text)
    if (parsed) { setText(toText(parsed)); if (parsed !== value) onChange(parsed) }
    else { setText(toText(value)); notify('La fecha no es válida. Use el formato día-mes-año, por ejemplo 05-03-2026.') }
  }
  return <span className="date" ref={box}>
    <input autoComplete="off" inputMode="numeric" placeholder="dd-mm-aaaa" aria-label={label} disabled={disabled} value={text}
      onChange={e => { setText(e.target.value); const p = parse(e.target.value); if (p) onChange(p) }}
      onBlur={commit} onKeyDown={e => e.key === 'Enter' && commit()} />
    <button type="button" aria-label="Abrir calendario" disabled={disabled} onClick={() => setOpen(!open)}><CalendarDays size={16} /></button>
    {required && <Required value={value} />}
    {open && <Popover anchor={box} onClose={() => setOpen(false)} className="calendar">
      <Calendar value={value} onPick={d => { onChange(d); setText(toText(d)); setOpen(false) }} />
    </Popover>}
  </span>
}
