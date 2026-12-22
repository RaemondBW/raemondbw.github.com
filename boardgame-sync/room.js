// No application server. PeerJS handles rendezvous and WebRTC carries the room.
const randomID = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2,'0')).join('')
const baseURL = 'https://raemond.com/boardgame-sync/'
const native = window.webkit?.messageHandlers?.tablecast
const sendNative = (type,value='') => native?.postMessage({type,value})
function startRoom(invite, name, demo) {
  const hosting = !invite
  const game = hosting ? createGame(demo) : null
  const [id,secret] = invite ? invite.split('.') : [randomID(),randomID()]
  const url = baseURL+'#'+id+'.'+secret
  const clients = new Map()
  const dealer = privateChannel(clients,dealStatus)
  let peer, uplink, timer, lastFrame, lastSent=0, ended=false, playerKey
  if (!hosting) {
    try {
      const key='seat-'+id
      playerKey = sessionStorage.getItem(key) || randomID()
      sessionStorage.setItem(key, playerKey)
    } catch { playerKey=randomID() }
  }
  if (!hosting) loadHand(id,playerKey)
  function transmit(conn,packet) {
    if (conn.open) conn.send(packet)
  }
  function sync() {
    render(game.state,1)
    for (const [player,conn] of clients) transmit(conn,{state:game.state,me:player.id})
  }
  function frame(jpeg,change) {
    if (!hosting || game.state.paused || ended) return
    if (change && game.action(game.host,{type:'change',...change})) sync()
    lastFrame = {jpeg,change}
    showFrame(lastFrame)
    const now = Date.now()
    if (now-lastSent<300 && !change) return
    lastSent=now
    for (const conn of clients.values()) {
      if (conn.bufferSize===0 && conn.dataChannel?.bufferedAmount<120000) transmit(conn,lastFrame)
    }
  }
  function accept(conn) {
    let player, count=0, since=Date.now()
    const deadline=setTimeout(()=>conn.close(),12000)
    conn.on('data',msg=>{
      if (!player) {
        if (msg?.secret!==secret || typeof msg.key!=='string' || !(player=game.join(msg.key,msg.name))) {
          conn.close()
          return
        }
        clearTimeout(deadline)
        const old=clients.get(player)
        clients.set(player,conn)
        old?.close()
        sync()
        if (lastFrame) transmit(conn,lastFrame)
        return
      }
      if (clients.get(player)!==conn) return
      if (msg?.receipt) {dealer.receipt(player,conn,msg.receipt); return}
      if (Date.now()-since>1000) { count=0; since=Date.now() }
      if (++count>12) return
      if (msg?.remoteDraw && player.id===game.state.controller) {
        remoteCommand(msg)
        return
      }
      if (!game.action(player,msg)) transmit(conn,{error:'Action unavailable. Check the board and try again.'})
      else sync()
    })
    function drop() {
      clearTimeout(deadline)
      if (clients.get(player)!==conn) return
      clients.delete(player)
      game.leave(player)
      sync()
    }
    conn.on('close',drop)
    conn.on('error',drop)
  }
  function retry() {
    if (ended || timer) return
    setStatus('Retrying')
    if (!hosting) document.querySelector('#hint').textContent='Waiting for the host. Keep the host phone awake and check the invite link. Retrying automatically…'
    timer=setTimeout(()=>{
      timer=null
      if (peer?.disconnected && !peer.destroyed) peer.reconnect()
      else if (!peer || peer.destroyed) connect()
      else if (!hosting && !uplink?.open) join()
    },3200)
  }
  function join() {
    if (uplink?.open) return
    uplink?.close()
    const conn=uplink=peer.connect('tc-'+id,{reliable:true})
    const deadline=setTimeout(()=>{ if (!conn.open) {conn.close();retry()} },14000)
    conn.on('open',()=>{clearTimeout(deadline);transmit(conn,{secret,key:playerKey,name})})
    conn.on('data',packet=>{
      if (conn!==uplink) return
      if (packet?.drawStage) { showStage(packet);return }
      if (packet?.privateCard) {
        if (receiveCard(packet.privateCard)) transmit(conn,{receipt:packet.privateCard.id})
      } else if (packet?.state) { setStatus('Live',true); render(packet.state,packet.me) }
      else if (packet?.jpeg) showFrame(packet)
      else if (packet?.error) toast(packet.error)
      else if (packet?.ended) { ended=true; peer.destroy(); roomEnded() }
    })
    const drop=()=>{ clearTimeout(deadline); if (conn===uplink) retry() }
    conn.on('close',drop)
    conn.on('error',drop)
  }
  function connect() {
    setStatus('Connecting')
    const p=peer=new Peer(hosting?'tc-'+id:'',{debug:0})
    p.on('open',()=>{
      if (p!==peer) return
      if (hosting) { setStatus('Online',true); readyToInvite(url) }
      else if (uplink?.open) setStatus('Live',true)
      else join()
    })
    p.on('connection', conn=>hosting?accept(conn):conn.close())
    p.on('error',err=>{
      if (p!==peer || ended) return
      if (err.type==='browser-incompatible') {
        setStatus('Offline')
        toast('WebRTC unavailable. Open in Safari or Chrome.')
      } else if (err.type!=='peer-unavailable' && !p.open && !p.disconnected) {
        p.destroy()
        retry()
      } else if (!p.open || (!hosting && !uplink?.open)) retry()
    })
    p.on('disconnected',()=>{if (peer===p) retry()})
  }
  if (hosting) sync()
  try { connect() } catch { setStatus('Offline');toast('Connection unavailable. Try restarting the room.') }
  return {
    frame, dealer,
    stage(drawStage,session) {
      for(const [p,c] of clients) if(p.id===game.state.controller) transmit(c,{drawStage,session})
    },
    action(a) {
      if (hosting) {
        if (game.action(game.host,a)) sync()
        else toast('Action unavailable. Check the board and try again.')
      } else if (uplink?.open) transmit(uplink,a)
      else toast('Reconnecting. Try again in a moment.')
    },
    end() {
      ended=true
      clearTimeout(timer)
      for (const conn of clients.values()) transmit(conn,{ended:true})
      setTimeout(()=>{peer?.destroy();if (native) sendNative('end');else location.replace(location.pathname)},250)
    }
  }
}
