const paths={
  net:'M3 19L9 13M11 11l4-5m2 1 3 7M12 13l6 3M2 19a2 2 0 104 0 2 2 0 10-4 0M8 12a2 2 0 104 0 2 2 0 10-4 0M14 5a2 2 0 104 0 2 2 0 10-4 0M18 16a2 2 0 104 0 2 2 0 10-4 0',
  eye:'M2 12Q12-3 22 12Q12 27 2 12ZM9 12a3 3 0 106 0 3 3 0 10-6 0',
  moon:'M20 15A9 9 0 019 3a9.5 9.5 0 1011 12Z',
  sun:'M7 12a5 5 0 1010 0 5 5 0 10-10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',

  shop:'M3 9l2-6h14l2 6a3 3 0 01-6 0 3 3 0 01-6 0 3 3 0 01-6 0M5 12v9h14v-9M10 21v-6h4v6',
  star:'M12 3l2.9 5.8 6.4.9-4.7 4.6 1.1 6.4-5.7-3-5.7 3 1.1-6.4-4.7-4.6 6.4-.9z',
  walk:'M13 4a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M5 13l2-4 5-2 3 4 4 1M12 7l-2 7 4 3 1 5M10 14l-2 4-4 3',
  locate:'M3 11l18-8-8 18-2-8z',
  panel:'M3 4h18v16H3zM9 4v16M5.5 8h1M5.5 12h1',
  sign:'M12 21V3M3 5h15l3 3-3 3H3zM18 14H5l-2 2.5L5 19h13z',
  chart:'M3 3v18h18M8 15v-4m5 4V6m5 9V9',
  lab:'M9 3h6M10 3v7l-6 9q-1 2 2 2h12q3 0 2-2l-6-9V3M7 15h10',
  swap:'M7 20V4L3 8m14-4v16l4-4M7 4l4 4m6 12-4-4',
  plus:'M12 4v16M4 12h16',
  logo:'M5 17V8a3 3 0 013-3h9M7 19h10a3 3 0 003-3V9M5 12h14M3 19a2 2 0 104 0 2 2 0 10-4 0M17 5a2 2 0 104 0 2 2 0 10-4 0',
  road:'M6 7a2.5 2.5 0 110-5 2.5 2.5 0 010 5Zm12 15a2.5 2.5 0 110-5 2.5 2.5 0 010 5ZM9 4.5h7a3.75 3.75 0 010 7.5H8a3.75 3.75 0 000 7.5h7',
  flag:'M5 21V4c5-5 9 5 15 0v11c-6 5-10-5-15 0',
  signal:'M9 8a6 6 0 000 8m6-8a6 6 0 010 8M6 5a10 10 0 000 14M18 5a10 10 0 010 14M11 12a1 1 0 102 0 1 1 0 10-2 0',
  bookmark:'M5 21V5a2 2 0 012-2h10a2 2 0 012 2v16l-7-5z',
  user:'M4 21v-2a6 5 0 016-5h4a6 5 0 016 5v2M8 7a4 4 0 108 0 4 4 0 10-8 0',
  pin:'M20 10q0 5-8 12-8-7-8-12a8 8 0 1116 0M9 10a3 3 0 106 0 3 3 0 10-6 0',
  bus:'M5 18V5q0-3 7-3t7 3v13H5Zm0-6h14M5 6h14M7 18v3m10-3v3M8 15h1m6 0h1',
  chevron:'M9 5l7 7-7 7', left:'M15 5l-7 7 7 7', arrow:'M4 12h16m-7-7 7 7-7 7',
  sliders:'M3 6h3m4 0h11M3 12h11m4 0h3M3 18h5m4 0h9M6 4h4v4H6ZM14 10h4v4h-4ZM8 16h4v4H8Z',
  search:'M3 10a7 7 0 1014 0 7 7 0 10-14 0m12 5 6 6',
  near:'M12 2v4m0 12v4M2 12h4m12 0h4M5 12a7 7 0 1014 0 7 7 0 10-14 0M11 12a1 1 0 102 0 1 1 0 10-2 0',
  upload:'M12 15V3m-6 6 6-6 6 6M3 15v5h18v-5',refresh:'M3 11a9 9 0 0116-5l2 3m0-6v6h-6M21 13a9 9 0 01-16 5l-2-3m0 6v-6h6',
  layers:'m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',close:'M5 5l14 14M19 5 5 19',check:'m4 12 5 5L20 6',
  play:'M7 3v18l14-9z'
}
export const icon=name=>'<svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" fill="none"><path d="'+paths[name]+'"/></svg>'
export const $=id=>document.getElementById(id)
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
export const clock=(t,sec=false)=>new Date(t*1000).toISOString().slice(11,sec?19:16)+(t<0?' −1':t>=86400?' +'+Math.floor(t/86400):'')
export const short=s=>s.replace(/^(Northbound|Southbound|Eastbound|Westbound) /,'').replace(/ \(.+\)$/,'')
