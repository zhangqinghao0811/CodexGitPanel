const drawings={
  branch:'M5 6v12M5 15c0-6 13-1 13-9M2.5 4a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0m13 0a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0m-13 16a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  repo:'M5 18V4a2 2 0 0 1 2-2h12v15H7a2 2 0 1 0 0 4h12v-4M9 5v9',
  down:'M5 9l7 7 7-7', right:'M9 5l7 7-7 7', prev:'M5 15l7-7 7 7', back:'M20 12H4m7-7-7 7 7 7',
  check:'M4 12l5 5L20 6', plus:'M4 12h16M12 4v16', minus:'M4 12h16', close:'M5 5l14 14M19 5 5 19',
  refresh:'M20 5v6h-6M20 11A8.5 8.5 0 1 0 18 18',
  pull:'M12 1.5v11M6 7l6 6 6-6M2 18.5h6m8 0h6M8 18.5a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  push:'M12 13V2M6 8l6-6 6 6M2 18.5h6m8 0h6M8 18.5a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  tree:'M5 5h5v5H5zM8 10v8h6m0-3h6v6h-6zM10 7h4m0-3h6v6h-6z',
  list:'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11',
  more:'M3 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0m8 0a1 1 0 1 0 2 0 1 1 0 1 0-2 0m8 0a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  undo:'M9 5l-6 6 6 6M4 11h10a6 6 0 0 1 6 6v2',
  file:'M5 2h9l5 5v15H5zM13 2v6h6M9 13h6m-6 4h6',
  folder:'M2 6h8l2 3h10v11H2z', open:'M2 19V5h8l2 3h8v3M2 19l4-8h16l-4 8z',
  image:'M3 4h18v16H3zM3 17l6-7 6 7m-2-2 3-3 5 5M15 8h1',
  search:'M17 10a7 7 0 1 0-14 0 7 7 0 1 0 14 0m-2 5 6 6',
  copy:'M9 8h11v13H9zM15 8V3H4v13h5',
  split:'M3 4h18v16H3zM12 4v16', unified:'M3 4h18v16H3zM3 12h18',
  code:'M7 6l-6 6 6 6m10-12 6 6-6 6M14 3l-4 18',
  collapse:'M16 7V3H3v13h4M7 7h14v14H7zM11 14h6',
  clean:'M22 12a10 10 0 1 0-20 0 10 10 0 1 0 20 0M7 12l3 3 7-7',
  graph:'M5 2v5m0 6v9M5 13a3 3 0 1 0 0-6 3 3 0 1 0 0 6m0 7c0-5 13-4 13-10V8m0 0a3 3 0 1 0 0-6 3 3 0 1 0 0 6',
  time:'M3 5v6h6m-6 0a9 9 0 1 1 2 7M12 7v6l4 2',
};
export function icon(name,size=16){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  const path=document.createElementNS(ns,'path');
  for (const [key,value] of Object.entries({viewBox:'0 0 24 24',width:size,height:size,fill:'none',stroke:'currentColor','stroke-width':1.65,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'})) svg.setAttribute(key,value);
  path.setAttribute('d',drawings[name] || drawings.file);
  svg.append(path);
  return svg;
}
