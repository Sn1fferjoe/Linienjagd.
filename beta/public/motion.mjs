// The train follows actual milestones, with no minimum wait or synthetic percent.
export function routeMotion(){
  return '<div class="thread43" aria-hidden="true"><svg viewBox="0 0 306 56"><path class="track43" d="M10 38H65Q74 38 81 31L94 18Q101 11 110 11H160Q168 11 175 18L188 31Q195 38 203 38H245Q253 38 259 32L269 22Q275 16 283 16H296"/><path pathLength="100" class="trace43" d="M10 38H65Q74 38 81 31L94 18Q101 11 110 11H160Q168 11 175 18L188 31Q195 38 203 38H245Q253 38 259 32L269 22Q275 16 283 16H296"/>'+[[10,38],[65,38],[110,11],[160,11],[203,38],[245,38],[296,16]].map(([x,y],i)=>'<circle cx="'+x+'" cy="'+y+'" r="4.8" style="--i:'+i+'"/>').join('')+'</svg></div>'
}
export function stage(el,index){
  if(!el)return
  const path=el.querySelector('.trace43')
  if(!path)return
  path.style.strokeDashoffset=100-[0,18,36,52,69,83,100][Math.min(6,index)]
  el.querySelectorAll('circle').forEach((c,i)=>c.classList.toggle('lit',i<=index))
}
