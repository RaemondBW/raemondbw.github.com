// The phone owns this model. Connections supply actions, never state or actor IDs.
function createGame(demo = false) {
  const host = {id: 1, name: 'Host', online: true, score: 0}
  const state = {
    catan:false, alignment:null, offer:null, controller:null,
    tray:null, rolled:false, lastTurn:null,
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
    if (state.offer?.by===p.id) state.offer=null
    if (state.controller===p.id) state.controller=null
    if (!state.tray && state.turn === p.id) state.turn = 1
    log(p,'left the table')
  }
  const point = p => p && [p.x,p.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)
  function xy(p) {
    const snap = n => state.snap ? (Math.min(state.snap-1,Math.floor(n*state.snap))+.5)/state.snap : n
    return {x:snap(p.x), y:snap(p.y)}
  }
  const order=()=>state.players.filter(p=>!p.sitOut && (p.online || state.tray))
  function nextPlayer() {
    const active=order()
    return active[(active.findIndex(x=>x.id===state.turn)+1)%active.length] || host
  }
  function expectedRoller() {
    const again=state.tray.doubles && state.dice?.rolls[0]===state.dice?.rolls[1]
    return state.rolled && !again ? nextPlayer() : order().find(q=>q.id===state.turn)
  }
  function recordRoll(roller,rolls,sides,physical) {
    if (state.tray) {
      state.lastTurn={turn:state.turn,dice:state.dice,rolled:state.rolled}
      state.turn=roller.id
      state.rolled=true
    }
    const sum=rolls.reduce((a,b)=>a+b,0)
    state.dice={rolls,sides,sum,name:roller.name,id:++serial,physical}
    log(roller,(physical?'rolled on camera · ':'rolled '+rolls.length+'d'+sides+' · ')+rolls.join(' + ')+(rolls.length>1?' = '+sum:''))
  }
  function action(p,a) {
    if (!p?.online || !a || typeof a !== 'object') return false
    const isHost = p === host
    const staff=isHost || p.id===state.controller
    switch (a.type) {
      case 'controller':
        if (!isHost || (a.id!==null && !state.players.some(q=>q.id===a.id && q!==host && q.online && !q.local))) return false
        state.controller=a.id
        break
      case 'local': {
        const name=clean(a.name,20)
        if (!staff || !name || state.players.length>=24 || state.players.some(q=>q.name.toLowerCase()===name.toLowerCase())) return false
        state.players.push({id:++serial,name,online:true,local:true,score:0})
        break
      }
      case 'seat': {
        if (!staff) return false
        const at=state.players.findIndex(q=>q.id===a.id)
        if (at<0) return false
        const q=state.players[at]
        if (a.op==='up' && at>0) {
          state.players.splice(at,1)
          state.players.splice(at-1,0,q)
        } else if (a.op==='toggle' && (q.sitOut || order().length>1)) {
          q.sitOut=!q.sitOut
          if (q.sitOut && q.id===state.turn) {state.turn=order()[0].id;state.rolled=false}
        } else if(a.op==='start' && !q.sitOut) {
          state.turn=q.id
          state.rolled=false
          log(p,'set '+q.name+' to roll next')
        } else return false
        state.lastTurn=null
        break
      }
      case 'tray': {
        if (!staff || state.demo) return false
        const count=a.count??2
        if (![1,2].includes(count) || (state.catan && count!==2)) return false
        if (a.box!==null && (!point(a.box) || !Number.isFinite(a.box.w) || !Number.isFinite(a.box.h) ||
            a.box.w<.06 || a.box.h<.06 || a.box.x+a.box.w>1 || a.box.y+a.box.h>1)) return false
        const options={count,doubles:!state.catan && count===2 && a.doubles===true}
        if (a.strip===true && !isHost) return false
        state.tray=a.strip===true ? {...options,strip:true} :
          a.box && {...options,x:a.box.x,y:a.box.y,w:a.box.w,h:a.box.h}
        state.rolled=false
        state.lastTurn=null
        log(p,state.tray?'enabled automatic turns':'stopped automatic turns')
        break
      }
      case 'physical':
      case 'correct': {
        if (!state.tray || state.paused || !(a.type==='physical'?isHost:staff) ||
          !Array.isArray(a.rolls) || a.rolls.length!==state.tray.count || !a.rolls.every(n=>Number.isInteger(n) && n>=1 && n<=6)) return false
        const roller=expectedRoller()
        if (!roller) return false
        recordRoll(roller,[...a.rolls],6,a.type==='physical')
        break
      }
      case 'undoRoll':
        if (!staff || !state.lastTurn) return false
        Object.assign(state,state.lastTurn)
        state.lastTurn=null
        log(p,'undid the last roll')
        break
      case 'preset':
        if (!staff || typeof a.catan!=='boolean' || state.pending || state.offer) return false
        state.catan=a.catan
        state.tray=state.lastTurn=null
        state.rolled=false
        state.alignment=null
        state.snap=0
        log(host,state.catan?'enabled Catan tools':'switched to open play')
        break
      case 'align': {
        if (!staff || !state.catan || state.pending) return false
        if (a.points!==null && !hexGuide(a.points)) return false
        state.alignment=a.points?.map(xy) ?? null
        break
      }
      case 'build': {
        if (!state.catan || state.pending || !point(a.from) ||
            !['Road','Settlement','City','Robber'].includes(a.kind)) return false
        const from=xy(a.from)
        let to=null
        if (a.kind==='Road') {
          if (!point(a.to) || Math.hypot(a.from.x-a.to.x,a.from.y-a.to.y)<.01) return false
          to=xy(a.to)
        }
        state.pending={id:++serial,kind:a.kind,by:p.id,from,to}
        log(p,'requested '+(a.kind==='Robber'?'a robber move':'a '+a.kind.toLowerCase()))
        break
      }
      case 'offer': {
        const give=clean(a.give,50),want=clean(a.want,50)
        if (!state.catan || state.offer || !give || !want) return false
        state.offer={id:++serial,by:p.id,give,want}
        log(p,'offers '+give+' for '+want)
        break
      }
      case 'respond': {
        const o=state.offer
        if (!o || a.id!==o.id || typeof a.accept!=='boolean') return false
        if (a.accept) {
          if (p.id===o.by) return false
          const sender=state.players.find(q=>q.id===o.by)
          log(p,'accepted '+sender.name+'’s trade · Exchange cards locally')
        } else {
          if (p.id!==o.by && !isHost) return false
          log(p,'withdrew the offer')
        }
        state.offer=null
        break
      }
      case 'change': {
        if (!isHost || !point(a)) return false
        const n = state.snap
        const cell = n ? String.fromCharCode(65+Math.min(n-1,Math.floor(a.x*n)))+(1+Math.min(n-1,Math.floor(a.y*n))) : ''
        state.change = {x:a.x,y:a.y,id:++serial,cell}
        if (point({x:a.x2,y:a.y2})) state.change.other={x:a.x2,y:a.y2}
        log({name:'Camera'},state.change.other?'noticed changes in two places':cell?'noticed a change near '+cell:'noticed a board change')
        break
      }
      case 'grid':
        if (!isHost || state.catan || ![0,3,6,8,9,10,12,15,19].includes(a.size)) return false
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
        if (state.pending?.id !== a.id || !state.pending || !(staff || (!a.done && state.pending.by===p.id))) return false
        const label=state.pending.kind?.toLowerCase()
        state.pending = null
        log(p,a.done ? (label?'confirmed the '+label+' placement':'confirmed the physical move') : 'cancelled the move')
        break
      case 'ping':
        if (!point(a)) return false
        state.ping = {id:++serial,x:a.x,y:a.y,name:p.name,at:Date.now()}
        break
      case 'roll': {
        if (state.tray && (a.count!==state.tray.count || a.sides!==6 || state.paused)) return false
        if (state.catan && (a.count!==2 || a.sides!==6)) return false
        if (![4,6,8,10,12,20,100].includes(a.sides) || !Number.isInteger(a.count) || a.count<1 || a.count>6) return false
        const rolls = Array.from({length:a.count}, () => {
          const byte = new Uint8Array(1)
          do { crypto.getRandomValues(byte) } while (byte[0] >= 256-256%a.sides)
          return byte[0]%a.sides+1
        })
        const roller=state.tray?expectedRoller():p
        if (!roller || (!staff && roller.id!==p.id)) return false
        recordRoll(roller,rolls,a.sides,false)
        break
      }
      case 'score':
        if (Math.abs(a.delta)!==1 || typeof a.delta!=='number') return false
        p.score += a.delta
        break
      case 'pass': {
        if (!staff && state.turn!==p.id) return false
        const next=nextPlayer()
        state.turn=next.id
        state.lastTurn=null
        state.rolled=false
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
if (typeof module !== 'undefined') {
  module.exports = createGame
  var hexGuide = require('./hex.js')
}
