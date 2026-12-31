// Keep the launcher independent of the map and route modules. Even a
// failed first import must leave the user with a working retry action.
const panel=document.getElementById('opening')
const retry=()=>{
  panel.hidden=false
  panel.innerHTML='<b>Start unterbrochen</b><small>Verbindung prüfen und noch einmal laden.</small><button type="button">Erneut laden</button>'
  panel.querySelector('button').onclick=()=>location.reload()
}
const timeout=setTimeout(retry,20000)
import('./app.mjs').catch(retry).finally(()=>clearTimeout(timeout))
