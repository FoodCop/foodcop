import {createFreeMap,currentLocation} from '/freeMap.js'
let controller
const $ = id => document.getElementById(id)
const sample = await fetch('/toronto.json').then(r=>r.json())
let places = sample, results, map, ready = false, popup, selected, warning = ''
const point = p => [p.lng,p.lat]
const rows = new Map()
function label(p) {
  const box = document.createElement('span')
  box.textContent = p.name
  const address = document.createElement('small')
  address.textContent = p.address
  box.append(address)
  return box
}
function select(p) {
  selected?.classList.remove('selected')
  selected = rows.get(p.id)
  selected.classList.add('selected')
  selected.scrollIntoView({block:'nearest'})
  if (!ready) return
  popup?.remove()
  map.easeTo({center:point(p),zoom:Math.max(15,map.getZoom())})
  popup = new maplibregl.Popup({offset:16,focusAfterOpen:false})
    .setLngLat(point(p)).setDOMContent(label(p)).addTo(map)
}
function fit() {
  controller?.fit(results)
}
function render(refit=true) {
  popup?.remove()
  const q = $('query').value.trim().toLowerCase()
  results = places.filter(p=>(p.name+' '+p.address).toLowerCase().includes(q))
  $('status').textContent = results.length+' of '+places.length+' listings · '+(warning || 'Select a pin or listing')
  rows.clear()
  $('list').replaceChildren()
  results.forEach((p,i)=>{
    const row = document.createElement('button')
    row.className='row'
    const number = document.createElement('i')
    number.textContent = i+1
    row.append(number,label(p))
    row.onclick = ()=>select(p)
    rows.set(p.id,row)
    $('list').append(row)
  })
  $('list').scrollTop = 0
  controller?.setPins(results)
  if (refit) fit()
}
$('query').oninput=()=>render()
$('reset').onclick=fit
function show(data,message='') {
  places=data
  warning=message
  $('query').value=''
  $('local').setAttribute('aria-pressed',String(data===sample))
  $('nearby').setAttribute('aria-pressed',String(data!==sample))
  render()
}
$('local').onclick=()=>show(sample)
$('nearby').onclick=async()=>{
  const {lat,lng}=map.getCenter()
  $('nearby').disabled=$('local').disabled=true
  $('status').textContent='Searching within 1 km of map center…'
  try {
    const res=await fetch('/nearby?lat='+lat+'&lng='+lng,{method:'POST'})
    if (!res.ok) throw Error(await res.text())
    show(await res.json(),'Geoapify · 1 km from search center')
  } catch(e) { show(sample,e.message) }
  finally { $('nearby').disabled=$('local').disabled=false }
}
render()
try {
  controller=createFreeMap(maplibregl,$('map'),{lat:43.66,lng:-79.39},{
    select(id) {
      const place=results.find(p=>p.id===id)
      if (place) select(place)
    },
    pick(p) {
      controller.locate(p)
      $('status').textContent='Selected '+p.lat.toFixed(5)+', '+p.lng.toFixed(5)
    },
    ready() {
      ready=true
      $('nearby').disabled=false
      $('gps').disabled=false
      render(false)
    },
    error() {
      $('status').textContent='Some map resources failed. The restaurant list is still available.'
    }
  })
  map=controller.map
  render()
  $('gps').onclick=async()=>{
    try {
      const p=await currentLocation()
      controller.locate(p)
      controller.fit([p])
      $('status').textContent='Showing your location'
    } catch { $('status').textContent='Location unavailable. Select a point on the map.' }
  }
} catch {
  warning='Map unavailable. Browse the list instead.'
  render(false)
}
