import { FormEvent, useEffect, useState } from 'react'

type Session = { token: string; role: string; displayName: string; email: string }
type Vehicle = {
  id: string; brand: string; name: string; engine?: string; category?: string
  price: number; condition: string; status: string; description?: string
  published: boolean; available: boolean
}
type InventoryItem = Vehicle & { chassis: string; modelId?: string }
type BuyerArea = {
  profile: { fullName: string; email?: string; phone?: string }
  interests: Array<{ id: string; stage: string; brand?: string; name?: string; createdAt?: string }>
  proposals: Array<{ id: string; status: string; brand?: string; name?: string; negotiatedPrice?: number }>
  purchases: Array<{ id: string; status: string; brand?: string; name?: string }>
}

const apiBase = import.meta.env.VITE_API_URL ?? 'http://localhost:8080'
const SESSION_KEY = 'sivacon_session'

function readSession(): Session | null {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Session | null } catch { return null }
}
function money(value: number) {
  return Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function App() {
  const [session, setSession] = useState<Session | null>(() => readSession())
  const [view, setView] = useState<'catalog' | 'admin' | 'buyer'>('catalog')
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [filters, setFilters] = useState({ brand: '', category: '', condition: '', minPrice: '', maxPrice: '' })
  const [catalogState, setCatalogState] = useState<'idle' | 'loading' | 'error'>('loading')
  const [catalogError, setCatalogError] = useState('')
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle | null>(null)
  const [interestOpen, setInterestOpen] = useState(false)
  const [adminLoginError, setAdminLoginError] = useState('')
  const [buyerMode, setBuyerMode] = useState<'login' | 'register'>('login')
  const [buyerError, setBuyerError] = useState('')
  const [buyerArea, setBuyerArea] = useState<BuyerArea | null>(null)
  const [buyerLoading, setBuyerLoading] = useState(false)
  const [inventory, setInventory] = useState<InventoryItem[]>([])
  const [inventoryLoading, setInventoryLoading] = useState(false)
  const [inventorySaving, setInventorySaving] = useState(false)
  const [inventoryError, setInventoryError] = useState('')

  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${apiBase}${path}`, init)
    const text = await response.text()
    let body: unknown = null
    try { body = text ? JSON.parse(text) : null } catch { body = text }
    if (!response.ok) {
      const message = typeof body === 'object' && body !== null
        ? String((body as { detail?: string; message?: string }).detail ?? (body as { message?: string }).message ?? '')
        : ''
      throw new Error(message || `Não foi possível concluir a operação (${response.status}).`)
    }
    return body as T
  }
  const authHeaders = (token = session?.token): Record<string, string> =>
    token ? { Authorization: `Bearer ${token}` } : {}

  async function loadCatalog(event?: FormEvent, filterValues = filters) {
    event?.preventDefault()
    setCatalogState('loading'); setCatalogError('')
    const query = new URLSearchParams()
    Object.entries(filterValues).forEach(([key, value]) => { if (value.trim()) query.set(key, value.trim()) })
    try {
      setVehicles(await request<Vehicle[]>(`/api/v1/catalog?${query.toString()}`))
      setCatalogState('idle')
    } catch (error) {
      setCatalogState('error'); setCatalogError(error instanceof Error ? error.message : 'Catálogo indisponível.')
    }
  }
  useEffect(() => { void loadCatalog() }, [])

  function clearFilters() {
    const emptyFilters = { brand: '', category: '', condition: '', minPrice: '', maxPrice: '' }
    setFilters(emptyFilters)
    void loadCatalog(undefined, emptyFilters)
  }

  function saveSession(result: { token: string; role: string; displayName: string; email: string }) {
    const next = { token: result.token, role: result.role, displayName: result.displayName, email: result.email }
    localStorage.setItem(SESSION_KEY, JSON.stringify(next)); setSession(next)
    setAdminLoginError(''); setBuyerError('')
  }
  function logout() {
    localStorage.removeItem(SESSION_KEY); localStorage.removeItem('sivacon_token')
    setSession(null); setBuyerArea(null); setInventory([]); setView('catalog')
  }

  async function adminLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setAdminLoginError('')
    const data = new FormData(event.currentTarget)
    try {
      const result = await request<Session>('/api/v1/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: data.get('email'), password: data.get('password') }),
      })
      if (!['ADMIN', 'MANAGER', 'STOCK'].includes(result.role)) throw new Error('Esta conta não possui acesso ao estoque.')
      saveSession(result); setView('admin'); await loadInventory(result.token)
    } catch (error) { setAdminLoginError(error instanceof Error ? error.message : 'Falha ao entrar.') }
  }

  async function buyerAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBuyerError('')
    const data = new FormData(event.currentTarget)
    const password = String(data.get('password') ?? '')
    if (password.length < 8) { setBuyerError('A senha deve ter pelo menos 8 caracteres.'); return }
    const payload = buyerMode === 'register'
      ? { email: data.get('email'), password, fullName: data.get('fullName'), phone: data.get('phone') }
      : { email: data.get('email'), password }
    try {
      const result = await request<Session>(`/api/v1/auth/${buyerMode === 'register' ? 'register' : 'login'}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      })
      if (result.role !== 'BUYER') throw new Error('Use a área de estoque para esta conta.')
      saveSession(result); await loadBuyerArea(result.token)
    } catch (error) { setBuyerError(error instanceof Error ? error.message : 'Falha ao autenticar.') }
  }

  async function loadBuyerArea(token = session?.token) {
    if (!token) return
    setBuyerLoading(true); setBuyerError('')
    try { setBuyerArea(await request<BuyerArea>('/api/v1/me', { headers: authHeaders(token) })) }
    catch (error) { setBuyerArea(null); setBuyerError(error instanceof Error ? error.message : 'Não foi possível carregar sua área.') }
    finally { setBuyerLoading(false) }
  }
  async function openBuyerArea() {
    setView('buyer')
    if (session?.role === 'BUYER') await loadBuyerArea()
  }

  async function loadInventory(token = session?.token) {
    if (!token) return
    setInventoryLoading(true); setInventoryError('')
    try { setInventory(await request<InventoryItem[]>('/api/v1/inventory', { headers: authHeaders(token) })) }
    catch (error) { setInventoryError(error instanceof Error ? error.message : 'Não foi possível carregar o estoque.') }
    finally { setInventoryLoading(false) }
  }
  async function createInventory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setInventoryError('')
    const data = new FormData(event.currentTarget)
    const price = Number(data.get('price'))
    const brand = String(data.get('brand') ?? '').trim()
    const name = String(data.get('name') ?? '').trim()
    const chassis = String(data.get('chassis') ?? '').trim()
    if (!brand || !name || !chassis || !Number.isFinite(price) || price < 0) {
      setInventoryError('Preencha marca, modelo, chassi e um preço válido.')
      return
    }
    if (!session || !['ADMIN', 'MANAGER', 'STOCK'].includes(session.role)) {
      setInventoryError('Faça login com um perfil autorizado para cadastrar unidades.')
      return
    }
    setInventorySaving(true)
    try {
      await request('/api/v1/inventory', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          brand,
          name,
          engine: String(data.get('engine') ?? '').trim() || null,
          category: String(data.get('category') ?? '').trim() || null,
          chassis,
          price,
          condition: String(data.get('condition') ?? 'NEW'),
          description: String(data.get('description') ?? '').trim() || null,
        }),
      })
      event.currentTarget.reset(); setNotice({ type: 'success', text: 'Unidade cadastrada como rascunho.' }); await loadInventory()
    } catch (error) { setInventoryError(error instanceof Error ? error.message : 'Não foi possível cadastrar a unidade.') }
    finally { setInventorySaving(false) }
  }
  async function togglePublication(item: InventoryItem) {
    try {
      await request(`/api/v1/inventory/${item.id}/publication`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ published: !item.published }),
      })
      await Promise.all([loadInventory(), loadCatalog()]); setNotice({ type: 'success', text: item.published ? 'Unidade retirada do catálogo.' : 'Unidade publicada.' })
    } catch (error) { setInventoryError(error instanceof Error ? error.message : 'Não foi possível alterar a publicação.') }
  }
  async function submitInterest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!selectedVehicle) return
    const data = new FormData(event.currentTarget)
    try {
      await request('/api/v1/interests', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ vehicleId: selectedVehicle.id, name: data.get('name'), email: data.get('email'), phone: data.get('phone'), message: data.get('message') }),
      })
      setSelectedVehicle(null); setInterestOpen(false); setNotice({ type: 'success', text: 'Interesse registrado. Nossa equipe entrará em contato.' })
      if (session?.role === 'BUYER') await loadBuyerArea()
    } catch (error) { setNotice({ type: 'error', text: error instanceof Error ? error.message : 'Não foi possível registrar o interesse.' }) }
  }

  function showVehicle(vehicle: Vehicle, interest = false) { setSelectedVehicle(vehicle); setInterestOpen(interest) }
  const authenticatedBuyer = session?.role === 'BUYER'

  return <main className="page-shell" id="inicio">
    <header className="site-header">
      <a className="brand" href="#inicio" aria-label="SIVACon, início">
        <span className="brand-mark">S</span>
        <span className="brand-name">SIVA<span>CON</span><small>MOTOS & EXPERIÊNCIAS</small></span>
      </a>
      <nav className="main-nav" aria-label="Navegação principal">
        <button className={view === 'catalog' ? 'nav-link active' : 'nav-link'} type="button" onClick={() => setView('catalog')}>Vitrine</button>
        <button className={view === 'buyer' ? 'nav-link active' : 'nav-link'} type="button" onClick={() => void openBuyerArea()}>Minha área</button>
        <button className={view === 'admin' ? 'nav-link active' : 'nav-link'} type="button" onClick={() => { setView('admin'); if (session && !authenticatedBuyer) void loadInventory() }}>Estoque</button>
      </nav>
      <div className="header-account">
        {session
          ? <><span className="account-name">{session.displayName}</span><button className="text-button" type="button" onClick={logout}>Sair</button></>
          : <button className="account-link" type="button" onClick={() => void openBuyerArea()}>Entrar <span aria-hidden="true">↗</span></button>}
      </div>
    </header>

    {notice && <p className={`notice ${notice.type}`} role="status">{notice.text}<button type="button" className="notice-close" onClick={() => setNotice(null)} aria-label="Fechar aviso">×</button></p>}

    {view === 'catalog' ? <>
      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow"><span className="eyebrow-dot" /> Sua próxima história começa aqui</span>
          <h1>Liberdade tem<br /><span>duas rodas.</span></h1>
          <p>Encontre a moto que combina com o seu caminho. Explore nosso catálogo e fale com quem entende do assunto.</p>
          <a className="button-primary" href="#catalogo">Encontrar minha moto <span aria-hidden="true">↘</span></a>
          <div className="hero-caption"><span className="caption-line" /> Feita para quem escolhe o próprio caminho</div>
        </div>
        <div className="hero-art" role="img" aria-label="Motocicleta clássica em uma estrada aberta">
          <div className="hero-image-credit">IMAGEM ILUSTRATIVA · UNSPLASH</div>
          <div className="hero-stamp"><span>O caminho</span><strong>é seu.</strong><i aria-hidden="true">↗</i></div>
          <span className="hero-index">01 <span>/</span> VITRINE</span>
        </div>
        <div className="hero-bottom"><span>VITRINE SIVACON</span><span>DESCUBRA · COMPARE · ESCOLHA</span><a href="#catalogo" aria-label="Descer para o catálogo">↓</a></div>
      </section>

      <section className="catalog-section" id="catalogo">
        <div className="section-heading">
          <div><span className="section-kicker">A seleção</span><h2>Encontre a sua.</h2><p>Modelos disponíveis para o próximo destino.</p></div>
          <div className="results-count"><span>{catalogState === 'idle' ? String(vehicles.length).padStart(2, '0') : '—'}</span><small>motos na vitrine</small></div>
        </div>
        <section className="filter-panel" aria-label="Filtros do catálogo">
          <div className="filter-heading"><div><span className="filter-icon" aria-hidden="true">⌕</span><div><strong>Refine sua busca</strong><small>Encontre o modelo ideal para você</small></div></div><button className="clear-button" type="button" onClick={clearFilters}>Limpar filtros</button></div>
          <form className="filter-form" onSubmit={loadCatalog}>
            <label>Marca<input value={filters.brand} onChange={e => setFilters({ ...filters, brand: e.target.value })} placeholder="Ex.: Honda" /></label>
            <label>Categoria<input value={filters.category} onChange={e => setFilters({ ...filters, category: e.target.value })} placeholder="Ex.: Street" /></label>
            <label>Condição<select value={filters.condition} onChange={e => setFilters({ ...filters, condition: e.target.value })}><option value="">Todas</option><option value="NEW">Nova</option><option value="USED">Usada</option></select></label>
            <label>Preço mínimo<input type="number" min="0" value={filters.minPrice} onChange={e => setFilters({ ...filters, minPrice: e.target.value })} placeholder="R$ 0" /></label>
            <label>Preço máximo<input type="number" min="0" value={filters.maxPrice} onChange={e => setFilters({ ...filters, maxPrice: e.target.value })} placeholder="Sem limite" /></label>
            <button className="search-button" type="submit" disabled={catalogState === 'loading'}>{catalogState === 'loading' ? 'Buscando...' : 'Buscar motos'} <span aria-hidden="true">→</span></button>
          </form>
        </section>

        {catalogState === 'error' && <div className="empty-state error-state"><span className="empty-mark">!</span><h3>Não conseguimos carregar a vitrine.</h3><p>{catalogError}</p><button className="button-outline" type="button" onClick={() => void loadCatalog()}>Tentar novamente</button></div>}
        {catalogState === 'loading' && <div className="loading-state"><span className="loader" />Buscando motos para você...</div>}
        {catalogState === 'idle' && (vehicles.length === 0
          ? <div className="empty-state"><span className="empty-mark">—</span><h3>Nenhuma moto por aqui.</h3><p>Tente ajustar os filtros ou veja todas as opções disponíveis.</p><button className="button-outline" type="button" onClick={clearFilters}>Limpar filtros</button></div>
          : <div className="catalog-grid">{vehicles.map((vehicle, index) => <article className="vehicle-card" key={vehicle.id}>
            <div className={`vehicle-visual vehicle-visual-${index % 3}`}>
              <span className="vehicle-number">SIVA CON <span>/{String(index + 1).padStart(2, '0')}</span></span>
              <span className="vehicle-emblem" aria-hidden="true">{vehicle.brand.slice(0, 1).toUpperCase()}</span>
              <span className="condition-tag">{vehicle.condition === 'NEW' ? '0 km' : 'Seminova'}</span>
              <span className="visual-caption">{vehicle.category || 'DUAS RODAS'}<span> · </span>{vehicle.engine || 'SUA PRÓXIMA VIAGEM'}</span>
            </div>
            <div className="vehicle-info">
              <div className="vehicle-title"><div><span className="vehicle-brand">{vehicle.brand}</span><h3>{vehicle.name}</h3></div><span className={`availability-dot ${vehicle.available ? 'is-available' : ''}`} title={vehicle.available ? 'Disponível' : 'Indisponível'} /></div>
              <div className="vehicle-meta">{vehicle.engine && <span>{vehicle.engine}</span>}{vehicle.category && <span>{vehicle.category}</span>}{vehicle.engine && vehicle.category && <span className="meta-divider">·</span>}</div>
              <div className="vehicle-bottom"><div><small>A partir de</small><strong>{money(vehicle.price)}</strong></div><button className="details-button" type="button" onClick={() => showVehicle(vehicle)} aria-label={`Ver detalhes de ${vehicle.brand} ${vehicle.name}`}>Ver detalhes <span aria-hidden="true">↗</span></button></div>
            </div>
          </article>)}</div>)}
      </section>
      <section className="closing-banner"><div><span className="section-kicker">Na estrada com você</span><h2>A escolha é sua.<br />A conversa também.</h2></div><button className="banner-link" type="button" onClick={() => void openBuyerArea()}>Acesse sua área <span aria-hidden="true">↗</span></button></section>
    </> : view === 'admin' ? <section className="workspace-section">
      <div className="workspace-heading"><div><span className="section-kicker">SIVA CON · PAINEL INTERNO</span><h1>{session && !authenticatedBuyer ? 'Gestão de estoque' : 'Acesso ao estoque'}</h1><p>Cadastre unidades e gerencie o que aparece na vitrine.</p></div><span className="workspace-badge"><span /> Ambiente local</span></div>
      <div className="admin-panel">
        {!session || authenticatedBuyer ? <><div className="panel-intro"><span className="section-kicker">ACESSO RESTRITO</span><h2>Entre na sua conta</h2><p>Use seu acesso de equipe para continuar.</p></div>
          <form className="login-form" onSubmit={adminLogin}>
            <label>E-mail<input name="email" type="email" required autoComplete="email" placeholder="voce@empresa.com" /></label>
            <label>Senha<input name="password" type="password" required autoComplete="current-password" placeholder="Sua senha" /></label>
            <button className="search-button" type="submit">Entrar no estoque <span aria-hidden="true">→</span></button>
          </form>
          {adminLoginError && <p className="notice error">{adminLoginError}</p>}
        </> : <><div className="panel-heading"><div><span className="section-kicker">INVENTÁRIO</span><h2>Unidades cadastradas</h2><p className="muted">Sessão: {session.role}</p></div><span className="inventory-count">{inventory.length} {inventory.length === 1 ? 'unidade' : 'unidades'}</span></div>
          <form className="inventory-form" onSubmit={createInventory}>
            <label>Marca<input name="brand" required maxLength={100} placeholder="Ex.: Honda" /></label><label>Modelo<input name="name" required maxLength={120} placeholder="Ex.: CG 160" /></label>
            <label>Motorização<input name="engine" maxLength={120} placeholder="Ex.: 162,7 cc" /></label><label>Categoria<input name="category" maxLength={80} placeholder="Ex.: Street" /></label>
            <label>Chassi<input name="chassis" required maxLength={80} placeholder="Identificação do chassi" /></label><label>Preço<input name="price" required type="number" min="0" step="0.01" placeholder="0,00" /></label>
            <label>Condição<select name="condition" defaultValue="NEW"><option value="NEW">Nova</option><option value="USED">Usada</option></select></label>
            <label className="wide-field">Descrição<input name="description" maxLength={2000} placeholder="Detalhes que ajudam a apresentar esta unidade" /></label>
            <button className="search-button" type="submit" disabled={inventorySaving}>{inventorySaving ? 'Cadastrando...' : 'Cadastrar unidade'} <span aria-hidden="true">→</span></button>
          </form>
          {inventoryError && <p className="notice error">{inventoryError}</p>}{inventoryLoading && <div className="loading-state"><span className="loader" />Carregando estoque...</div>}
          <div className="inventory-list">{inventory.map(item => <article className="inventory-row" key={item.id}><div className="inventory-initial">{item.brand.slice(0, 1).toUpperCase()}</div><div className="inventory-details"><strong>{item.brand} {item.name}</strong><small>Chassi: {item.chassis} <span>·</span> {item.status}</small></div><button className="button-outline" type="button" onClick={() => void togglePublication(item)}>{item.published ? 'Retirar da vitrine' : 'Publicar na vitrine'}</button></article>)}</div>
        </>}
      </div>
    </section> : <section className="workspace-section buyer-workspace">
      <div className="workspace-heading"><div><span className="section-kicker">SIVA CON · SUA JORNADA</span><h1>{session && authenticatedBuyer ? `Olá, ${buyerArea?.profile.fullName || session.displayName}.` : 'Sua próxima moto, mais perto.'}</h1><p>Acompanhe seus contatos e novidades em um só lugar.</p></div><span className="workspace-badge"><span /> Área do comprador</span></div>
      <div className="admin-panel buyer-panel">
        {!session || !authenticatedBuyer ? <><div className="panel-intro"><span className="section-kicker">{buyerMode === 'register' ? 'PRIMEIRO ACESSO' : 'BEM-VINDO DE VOLTA'}</span><h2>{buyerMode === 'register' ? 'Vamos começar.' : 'Entre na sua área.'}</h2><p>{buyerMode === 'register' ? 'Crie sua conta e acompanhe sua jornada com a SIVACon.' : 'Acompanhe seus atendimentos e propostas.'}</p></div>
          <form className="login-form" onSubmit={buyerAuth}>
            {buyerMode === 'register' && <label>Nome completo<input name="fullName" required maxLength={160} autoComplete="name" placeholder="Como podemos chamar você?" /></label>}
            <label>E-mail<input name="email" type="email" required maxLength={254} autoComplete="email" placeholder="voce@email.com" /></label><label>Senha<input name="password" type="password" required minLength={8} autoComplete={buyerMode === 'register' ? 'new-password' : 'current-password'} placeholder="Mínimo de 8 caracteres" /></label>
            {buyerMode === 'register' && <label>Telefone <span className="optional-label">opcional</span><input name="phone" maxLength={32} autoComplete="tel" placeholder="(00) 00000-0000" /></label>}
            <button className="search-button" type="submit">{buyerMode === 'register' ? 'Criar minha conta' : 'Entrar na minha área'} <span aria-hidden="true">→</span></button>
          </form><button type="button" className="switch-auth" onClick={() => { setBuyerMode(buyerMode === 'login' ? 'register' : 'login'); setBuyerError('') }}>{buyerMode === 'login' ? 'Ainda não tem conta? Criar agora' : 'Já tem conta? Entrar'}</button>
          {buyerError && <p className="notice error">{buyerError}</p>}
        </> : buyerLoading ? <div className="loading-state"><span className="loader" />Carregando sua área...</div> : buyerArea && <><div className="panel-heading"><div><span className="section-kicker">SEU ESPAÇO</span><h2>É bom ter você por aqui.</h2><p className="muted">{buyerArea.profile.email}</p></div></div>
          <div className="buyer-records">
            <section className="record-card"><span className="record-index">01</span><div><h3>Atendimentos</h3><p>{buyerArea.interests.length ? 'Acompanhe os contatos sobre as motos que chamaram sua atenção.' : 'Quando demonstrar interesse em uma moto, seu atendimento aparece aqui.'}</p>{buyerArea.interests.length ? <ul>{buyerArea.interests.map(item => <li key={item.id}>{item.brand} {item.name}<span>{item.stage}</span></li>)}</ul> : <span className="record-empty">Nenhum atendimento registrado</span>}</div></section>
            <section className="record-card"><span className="record-index">02</span><div><h3>Propostas</h3><p>Consulte as condições compartilhadas pela nossa equipe.</p>{buyerArea.proposals.length ? <ul>{buyerArea.proposals.map(item => <li key={item.id}>{item.brand} {item.name}<span>{item.status}{item.negotiatedPrice != null && ` · ${money(item.negotiatedPrice)}`}</span></li>)}</ul> : <span className="record-empty">Nenhuma proposta disponível</span>}</div></section>
            <section className="record-card"><span className="record-index">03</span><div><h3>Compras</h3><p>Uma nova história sobre duas rodas começa aqui.</p>{buyerArea.purchases.length ? <ul>{buyerArea.purchases.map(item => <li key={item.id}>{item.brand} {item.name}<span>{item.status}</span></li>)}</ul> : <span className="record-empty">Nenhuma compra registrada</span>}</div></section>
          </div>
        </>}
      </div>
    </section>}

    {selectedVehicle && <div className="modal-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) { setSelectedVehicle(null); setInterestOpen(false) } }}>
      {interestOpen ? <form className="interest-modal" onSubmit={submitInterest} onMouseDown={e => e.stopPropagation()}><button className="close" type="button" onClick={() => { setSelectedVehicle(null); setInterestOpen(false) }} aria-label="Fechar">×</button>
        <span className="section-kicker">UM BOM COMEÇO</span><h2>Vamos conversar?</h2><p className="modal-description">Conte como podemos ajudar você com a {selectedVehicle.brand} {selectedVehicle.name}.</p><label>Nome<input name="name" required maxLength={160} autoComplete="name" placeholder="Seu nome" /></label><label>E-mail<input name="email" type="email" required maxLength={254} autoComplete="email" placeholder="voce@email.com" /></label><label>Telefone<input name="phone" maxLength={32} autoComplete="tel" placeholder="(00) 00000-0000" /></label><label>Mensagem<textarea name="message" required maxLength={2000} defaultValue="Gostaria de saber mais sobre esta moto." /></label><button className="search-button" type="submit">Enviar meu interesse <span aria-hidden="true">→</span></button>
      </form> : <section className="interest-modal detail-modal" onMouseDown={e => e.stopPropagation()}><button className="close" type="button" onClick={() => setSelectedVehicle(null)} aria-label="Fechar">×</button><span className="section-kicker">{selectedVehicle.brand} · {selectedVehicle.condition === 'NEW' ? '0 KM' : 'SEMINOVA'}</span><h2>{selectedVehicle.name}</h2><p className="modal-description">{selectedVehicle.description || 'Uma nova possibilidade para o seu caminho. Fale com nossa equipe para saber mais.'}</p><div className="detail-price"><small>Investimento</small><strong>{money(selectedVehicle.price)}</strong></div><p className={selectedVehicle.available ? 'availability available' : 'availability'}><span className={`availability-dot ${selectedVehicle.available ? 'is-available' : ''}`} />{selectedVehicle.available ? 'Disponível para interesse' : 'Indisponível no momento'}</p>{selectedVehicle.available && <button className="search-button" type="button" onClick={() => setInterestOpen(true)}>Tenho interesse <span aria-hidden="true">→</span></button>}</section>}
    </div>}

    <footer className="site-footer"><a className="brand footer-brand" href="#inicio"><span className="brand-mark">S</span><span className="brand-name">SIVA<span>CON</span><small>MOTOS & EXPERIÊNCIAS</small></span></a><span>Uma nova história começa em cada caminho.</span><span>© SIVACon · Projeto acadêmico</span></footer>
  </main>
}
