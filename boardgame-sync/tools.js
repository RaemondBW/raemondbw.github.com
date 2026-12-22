// Private draw. Keep the selected seat fixed from shielding until the dealer clears the lens.
let seat, ticket, shielding=false, captureTimeout, drawSession, byRemote=false
function stage(label) {
  if (me===1 && byRemote) room.stage(label,drawSession)
}
function remoteCommand(msg) {
  if (!native || state.demo || me!==1) return
  if (msg.remoteDraw==='begin' && typeof msg.session==='string' && /^[a-f0-9]{32}$/.test(msg.session)) {
    const recipient=state.players.find(p=>p.id===msg.seat && p.online && !p.local && p.id!==1)
    if (!recipient || state.paused || drawDialog.open || shielding) {room.stage('unavailable',msg.session);return}
    drawSession=msg.session
    byRemote=true
    seat=recipient
    drawDialog.showModal()
    beginShield()
  } else if (byRemote && shielding && msg.session===drawSession) {
    if (msg.remoteDraw==='capture' && !$('capture').disabled && !$('capture').hidden) $('capture').click()
    if (msg.remoteDraw==='clear' && !$('clear').hidden) $('clear').click()
  }
}
function showStage({drawStage:s,session}) {
  if (session!==drawSession || me===1) return
  if (s==='unavailable' || s==='closed') {
    shielding=false
    drawDialog.close()
    if (s==='unavailable') toast('Camera busy or player unavailable.')
  } else if (s==='ready') shieldReady()
  else dealStatus(s)
}
const drawDialog=$('private')
$('deal').onclick=()=>{
  const players=state.players.filter(p=>p.online && p.id!==1 && !p.local)
  if (!players.length) {toast('Invite a player to join in a browser first.');return}
  if (state.paused) {toast('Resume the board before starting a draw.');return}
  $('recipient').replaceChildren(new Option('Choose a player…',''),...players.map(p=>new Option(p.name,p.id)))
  $('shield').disabled=true
  $('recipient').onchange=()=>{$('shield').disabled=!$('recipient').value}
  $('dealTitle').textContent='Private card'
  $('dealText').textContent='Choose the player who gets this card. Keep the card face down until the camera is private.'
  $('capture').hidden=$('clear').hidden=true
  $('recipient').hidden=$('shield').hidden=$('back').hidden=false
  drawDialog.showModal()
}
$('back').onclick=()=>drawDialog.close()
drawDialog.oncancel=e=>{if (shielding) e.preventDefault()}
$('shield').onclick=()=>{
  seat=state.players.find(p=>p.id===Number($('recipient').value) && p.online && !p.local && p.id!==1)
  if (!seat) {drawDialog.close();toast('Player disconnected. Choose again.');return}
  drawSession=randomID()
  byRemote=false
  beginShield()
}
function beginShield() {
  shielding=true
  $('capture').hidden=$('clear').hidden=true
  $('dealTitle').textContent='For '+seat.name
  $('recipient').hidden=$('shield').hidden=$('back').hidden=true
  $('dealText').textContent='Keep the card face down. Pausing the board…'
  if (me!==1) {
    act('remoteCommand',{remoteDraw:'begin',seat:seat.id,session:drawSession})
    return
  }
  act('pause',{value:true})
  sendNative('shield')
}
function shieldReady() {
  if (!shielding || !state.paused) return
  stage('ready')
  $('dealText').textContent='Board paused. Shield the card from others. Hold it upright, face toward the rear lens, centered about 8 inches (20 cm) away. Only the center crop goes to '+seat.name+'. Keep other cards clear.'
  $('capture').hidden=$('clear').hidden=false
  $('capture').disabled=false
}
$('capture').onclick=()=>{
  $('capture').disabled=true
  $('dealText').textContent='Hold still for a moment…'
  if (me!==1) {act('remoteCommand',{remoteDraw:'capture',session:drawSession});return}
  ticket=randomID()
  sendNative('capture',ticket)
  captureTimeout=setTimeout(()=>{ticket=null;dealStatus('failed')},7500)
}
function deliverCard(id,jpeg) {
  if (!shielding || !state.paused || !ticket || ticket!==id) return
  clearTimeout(captureTimeout)
  ticket=null
  room.dealer.send(seat.id,id,jpeg)
}
function dealStatus(status) {
  if (!shielding) return
  stage(status)
  $('dealText').textContent={
    sending:'Sending privately to '+seat.name+'…',
    received:seat.name+' received the card. Put it face down and clear the lens before resuming.',
    unknown:'Delivery unconfirmed. Check with '+seat.name+' before dealing again. Clear the lens before resuming.',
    failed:'No card sent. Check the camera and that '+seat.name+' is still connected.'
  }[status]
  $('capture').hidden=status!=='failed'
  $('capture').disabled=false
}
$('clear').onclick=()=>{
  if (me!==1) {act('remoteCommand',{remoteDraw:'clear',session:drawSession});return}
  stage('closed')
  byRemote=false
  clearTimeout(captureTimeout)
  room.dealer.reset()
  ticket=null
  shielding=false
  sendNative('clear')
  act('pause',{value:false})
  drawDialog.close()
}
let pocket=[], pocketKey
function loadHand(id,key) {
  pocketKey='hand-'+id+'-'+key
  try {pocket=JSON.parse(sessionStorage.getItem(pocketKey)||'[]')} catch {pocket=[]}
  displayHand()
}
function saveHand() {
  try {sessionStorage.setItem(pocketKey,JSON.stringify(pocket))}
  catch {
    try {sessionStorage.removeItem(pocketKey)} catch {}
    toast('Hand in memory only. Keep this tab open.')
  }
  displayHand()
}
function receiveCard(card) {
  if (!pocketKey || !/^[a-f0-9]{32}$/.test(card?.id) || typeof card.jpeg!=='string' || !card.jpeg) return false
  if (pocket.some(c=>c.id===card.id)) return true
  pocket.push({id:card.id,jpeg:card.jpeg})
  toast('Private card received · Open My hand')
  saveHand()
  return true
}
function displayHand() {
  $('hand').textContent='My hand · '+pocket.length
  $('hand').hidden=!pocket.length
  if (pocket.length) $('controls').hidden=false
  $('held').replaceChildren()
  pocket.forEach((card,i)=>{
    const tile=node('button','Card '+(i+1),'cardBack')
    tile.onclick=()=>{
      if (tile.firstElementChild) {displayHand();return}
      displayHand()
      const pic=node('img','')
      pic.src='data:image/jpeg;base64,'+card.jpeg
      pic.alt='Private card '+(i+1)
      const face=$('held').children[i]
      face.replaceChildren(pic)
      const discard=node('button','Discard this card','discard')
      discard.onclick=()=>{
        discard.textContent='Confirm discard'
        discard.onclick=()=>{pocket.splice(i,1);saveHand();if (!pocket.length) $('pocket').close()}
      }
      $('held').append(discard)
    }
    $('held').append(tile)
  })
}
$('hand').onclick=()=>{displayHand();$('pocket').showModal()}
$('closeHand').onclick=()=>$('pocket').close()
$('pocket').onclose=displayHand
document.addEventListener('visibilitychange',()=>{if(document.hidden) $('pocket').close()})
window.addEventListener('pagehide',()=>{ $('pocket').close();displayHand() })
function clearHand() {
  if (!pocketKey) return
  pocket=[]
  try {sessionStorage.removeItem(pocketKey)} catch {}
  displayHand()
  $('pocket').close()
}

// Physical game controls. The only trade information exchanged is an announced offer.
let calibration=[], guide=null, guideKey='', presetActive=false
const kinds=['Road','Settlement','City','Robber']
function renderTools() {
  const active=!!state.catan
  $('controls').hidden=!staff() && !active && !pocket.length
  $('presetLabel').hidden=!staff() || !('catan' in state)
  $('presetName').hidden=staff() || !active
  $('preset').value=active?'catan':'open'
  $('preset').disabled=!!state.pending || !!state.offer
  $('align').hidden=!staff() || !active
  $('align').textContent=state.alignment?'Unsnap':mode==='align'?'Cancel':'Align hexes'
  $('align').disabled=!!state.pending
  $('builds').hidden=$('trade').hidden=!active
  $('gridLabel').hidden=me!==1 || active
  $('deal').hidden=!staff() || (!native && me===1) || state.demo
  if (!staff() && drawDialog.open) {
    shielding=false
    drawDialog.close()
  }
  $('count').disabled=$('sides').disabled=active || !!state.tray
  if (active!==presetActive) {
    mode='move';origin=selected=null
    $('count').value=active?2:1
    $('sides').value=6
    presetActive=active
  }
  if (state.tray) {
    $('count').value=state.tray.count||2
    $('sides').value=6
  }
  renderWatch()
  const key=JSON.stringify(state.alignment)
  if (key!==guideKey) {guide=hexGuide(state.alignment);guideKey=key}
  const offer=state.offer
  $('tradeForm').hidden=!!offer
  $('offer').hidden=!offer
  if (offer) {
    $('offer').querySelector('p').textContent=nameOf(offer.by)+' offers '+offer.give+' for '+offer.want+'. Exchange cards at the table.'
    $('accept').hidden=me===offer.by
    $('withdraw').hidden=me!==1 && me!==offer.by
  }
}
$('preset').onchange=()=>act('preset',{catan:$('preset').value==='catan'})
$('align').onclick=()=>{
  if (state.alignment) {act('align',{points:null});return}
  calibration=[]
  setMode(mode==='align'?'move':'align')
  renderTools()
}
$('tradeForm').onsubmit=e=>{
  e.preventDefault()
  act('offer',{give:$('give').value,want:$('want').value})
  e.target.reset()
}
$('withdraw').onclick=()=>act('respond',{id:state.offer.id,accept:false})
$('accept').onclick=()=>act('respond',{id:state.offer.id,accept:true})
function toolTap(pt) {
  if (mode!=='align' && !kinds.includes(mode)) return false
  if (state.pending) {toast('Wait for the current placement.');return true}
  if (mode==='align') {
    calibration.push(pt)
    if (calibration.length===3) {
      if (hexGuide(calibration)) {
        act('align',{points:calibration})
        setMode('move')
      } else toast('Choose three neighboring tile centers in a triangle.')
      calibration=[]
    }
    draw()
    return true
  }
  const target=guide?.nearest(mode,pt)
  if (mode==='Road') {
    if (target) act('build',{kind:mode,from:target.from,to:target.to})
    else if (origin) act('build',{kind:mode,from:origin,to:pt})
    else {origin=pt;draw();return true}
  } else act('build',{kind:mode,from:target||pt})
  setMode('move')
  return true
}
function drawGuide() {
  const dots=pts=>pts.map(p=>'<circle cx="'+p.x*1000+'" cy="'+p.y*1000+'" r="11"/>').join('')
  let marks=''
  if (mode==='tray') {
    $('tip').textContent=trayStart?'Tap the opposite corner of the dice area.':'Tap one corner of the dice area on the board.'
    if (trayStart) marks=dots([trayStart])
  } else if (mode==='align') {
    $('tip').textContent='Tap the centers of three tiles sharing one corner · '+calibration.length+'/3'
    marks=dots(calibration)
  } else if (kinds.includes(mode)) {
    $('tip').textContent=mode==='Road'?(guide?'Tap the middle of an edge.':origin?'Tap the other end of the road.':'Tap both ends of the road.'):mode==='Robber'?'Tap the destination tile.':'Tap the corner for the '+mode.toLowerCase()+'.'
    if (guide && !state.pending) {
      if (mode==='Road') marks=guide.edges.map(e=>'<path d="M'+e.from.x*1000+' '+e.from.y*1000+'L'+e.to.x*1000+' '+e.to.y*1000+'"/>').join('')
      else marks=dots(mode==='Robber'?guide.centers:guide.vertices)
    }
  }
  $('guides').innerHTML=marks
}
setup()
