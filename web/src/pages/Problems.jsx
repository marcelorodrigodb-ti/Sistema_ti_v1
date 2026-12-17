import React, { useEffect, useState } from 'react'
import { CircleCheck, TriangleAlert } from 'lucide-react'
import { api } from '../api.js'
import { Table, useData } from '../ui.jsx'

// Hosts monitoreados que hoy no responden al ping (se actualiza solo cada 15 s).
// Redes → Problemas: los hosts que hoy no responden, con desde cuándo y qué equipo son.
export default function Problems() {
  const [hosts] = useData('/hosts')
  const [status, setStatus] = useState({ hosts: {}, at: null })
  useEffect(() => {
    const load = () => api('/diagrams/status').then(setStatus).catch(() => {})
    load()
    const t = setInterval(load, 15000)
    return () => clearInterval(t)
  }, [])
  const down = hosts.filter(h => status.hosts[h.id] && !status.hosts[h.id].up)
  const watched = hosts.filter(h => status.hosts[h.id]).length
  return <div className="container">
    <h1>Problemas</h1>
    <p className="subtitle">Equipos monitoreados que no responden al ping en este momento.
      {status.at && <> Actualizado {new Date(status.at).toLocaleTimeString('es')}.</>}</p>
    <div className={'card prob-sum ' + (down.length ? 'bad' : 'ok')}>
      {down.length ? <TriangleAlert size={20} /> : <CircleCheck size={20} />}
      <b>{down.length}</b> sin respuesta <span className="muted">de {watched} monitoreados</span>
    </div>
    <Table empty="Todos los equipos monitoreados responden." head={['Host', 'IP', 'Tipo', 'Marca', 'Modelo']}
      rows={down.map(h => ({ key: h.id, cells: [<b>{h.hostname}</b>, h.ip || '—', h.device || '—', h.brand || '—', h.model || '—'] }))} />
  </div>
}
