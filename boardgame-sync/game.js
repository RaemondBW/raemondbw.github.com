// The phone owns this model. Connections supply actions, never state or actor IDs.
function createGame(demo = false) {
  const host = {id: 1, name: 'Host', online: true, score: 0}
  const state = {
    demo, players: [host], turn: 1, paused: false, pending: null, ping: null,
    pieces: demo ? [{id: 1, rev: 0, color: 0, x: .134, y: .756}, {id: 2, rev: 0, color: 1, x: .24, y: .71}] : [],
    dice: null, log: [], revision: 0, snap: 0, change: null
  }
  const keys = new Map()
  let serial = 2
  const clean = (s, max) => typeof s === 'string' ? s.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,max) : ''
  function log(p, message) {
    state.log.unshift({id: ++serial, name: p.name, message, at: Date.now()})
    state.log.length = Math.min(50, state.log.length)
  }
  function join(key, name) {
    if (!/^[a-f0-9]{32}$/.test(key) || !clean(name,20)) return null
    let p = keys.get(key)
    if (!p) {
      if (keys.size >= 24) return null
      let label = clean(name,20)
      while (state.players.some(player => player.name.toLowerCase() === label.toLowerCase())) label += '·'
      p = {id: ++serial, name: label, online: false, score: 0}
      keys.set(key,p)
      state.players.push(p)
    }
    if (!p.online) log(p,'joined the table')
    p.online = true
    return p
  }
  function leave(p) {
    p.online = false
    if (state.turn === p.id) state.turn = 1
    log(p,'left the table')
  }
  const point = p => p && [p.x,p.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)
  function xy(p) {
    const snap = n => state.snap ? (Math.min(state.snap-1,Math.floor(n*state.snap))+.5)/state.snap : n
    return {x:snap(p.x), y:snap(p.y)}
  }
  function action(p,a) {
    if (!p?.online || !a || typeof a !== 'object') return false
    const isHost = p === host
    switch (a.type) {
      case 'change': {
        if (!isHost || !point(a)) return false
        const n = state.snap
        const cell = n ? String.fromCharCode(65+Math.min(n-1,Math.floor(a.x*n)))+(1+Math.min(n-1,Math.floor(a.y*n))) : ''
        state.change = {x:a.x,y:a.y,id:++serial,cell}
        log({name:'Camera'},cell?'noticed a change near '+cell:'noticed a board change')
        break
      }
      case 'grid':
        if (!isHost || ![0,3,6,8,9,10,12,15,19].includes(a.size)) return false
        state.snap = a.size
        break
      case 'pause':
        if (!isHost) return false
        state.paused = !!a.value
        log(host,state.paused ? 'paused the camera' : 'resumed the camera')
        break
      case 'place':
        if (!point(a) || !Number.isInteger(a.color) || a.color<0 || a.color>5 || state.pieces.length>=100) return false
        state.pieces.push({id:++serial,rev:0,color:a.color,label:clean(a.label,3),...xy(a)})
        log(p,'placed a token')
        break
      case 'move':
      case 'remove': {
        const piece = state.pieces.find(t => t.id === a.id)
        if (!piece || piece.rev !== a.rev) return false
        if (a.type === 'move') {
          if (!point(a)) return false
          Object.assign(piece,xy(a),{rev: ++serial})
          log(p,'moved a token')
        } else {
          state.pieces.splice(state.pieces.indexOf(piece),1)
          log(p,'removed a token')
        }
        break
      }
      case 'request':
        if (state.pending || !point(a.from) || !point(a.to)) return false
        state.pending = {id:++serial,by:p.id,from:xy(a.from),to:xy(a.to)}
        log(p,'requested a physical move')
        break
      case 'resolve':
        if (state.pending?.id !== a.id || !state.pending || !(isHost || (!a.done && state.pending.by===p.id))) return false
        state.pending = null
        log(p,a.done ? 'confirmed the physical move' : 'cancelled the move')
        break
      case 'ping':
        if (!point(a)) return false
        state.ping = {id:++serial,x:a.x,y:a.y,name:p.name,at:Date.now()}
        break
      case 'roll': {
        if (![4,6,8,10,12,20,100].includes(a.sides) || !Number.isInteger(a.count) || a.count<1 || a.count>6) return false
        const rolls = Array.from({length:a.count}, () => {
          const byte = new Uint8Array(1)
          do { crypto.getRandomValues(byte) } while (byte[0] >= 256-256%a.sides)
          return byte[0]%a.sides+1
        })
        const sum = rolls.reduce((a,b)=>a+b,0)
        state.dice = {rolls,sides:a.sides,sum,name:p.name,id:++serial}
        log(p,'rolled '+a.count+'d'+a.sides+' · '+rolls.join(' + ')+(rolls.length>1?' = '+sum:''))
        break
      }
      case 'score':
        if (Math.abs(a.delta)!==1 || typeof a.delta!=='number') return false
        p.score += a.delta
        break
      case 'pass': {
        if (!isHost && state.turn!==p.id) return false
        const active = state.players.filter(x=>x.online)
        const next = active[(active.findIndex(x=>x.id===state.turn)+1)%active.length]
        state.turn = next.id
        log(p,'passed to '+next.name)
        break
      }
      case 'note': {
        const message = clean(a.text,180)
        if (!message) return false
        log(p,'“'+message+'”')
        break
      }
      default: return false
    }
    state.revision++
    return true
  }
  log(host,'opened the table')
  return {state,host,join,leave,action}
}
if (typeof module !== 'undefined') module.exports = createGame
