// The common room state, log, and public frame cache never contain private images.
// Only the live connection for the selected seat receives this packet.
function privateChannel(clients, onStatus) {
  let pending
  function reset() {
    clearTimeout(pending?.timer)
    pending=null
  }
  function send(playerID,id,jpeg) {
    reset()
    const pair=Array.from(clients).find(([p,c])=>p.id===playerID && p.online && c.open)
    if (!pair || !jpeg) {onStatus('failed');return}
    const [player,conn]=pair
    const timer=setTimeout(()=>{reset();onStatus('unknown')},14000)
    pending={player,conn,id,timer}
    onStatus('sending')
    try {conn.send({privateCard:{id,jpeg}})} catch {reset();onStatus('unknown')}
  }
  function receipt(player,conn,id) {
    if (!pending || player!==pending.player || conn!==pending.conn || id!==pending.id) return
    reset()
    onStatus('received')
  }
  return {send,receipt,reset}
}
if (typeof module!=='undefined') module.exports=privateChannel
