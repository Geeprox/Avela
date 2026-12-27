const symbols={
 globe:'M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0M2 12h20M12 2c-6 5-6 15 0 20 6-5 6-15 0-20',
 noCaptions:'M4 4l16 16M8 4h11a2 2 0 0 1 2 2v10M16 20H5a2 2 0 0 1-2-2V8M7 15h4m3-6h3',
 lines:'M4 5h16M4 12h10M4 19h13',
 frame:'M9 4H5a2 2 0 0 0-2 2v3M15 4h4a2 2 0 0 1 2 2v3M3 15v3a2 2 0 0 0 2 2h4M21 15v3a2 2 0 0 1-2 2h-4M10 9l5 3-5 3Z',
 book:'M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14',
 tune:'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0',
 keyboard:'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M6 9h.2M10 9h.2M14 9h.2M18 9h.2M6 12h.2M10 12h.2M14 12h.2M18 12h.2M8 15h8',
 mic:'M8 6a4 4 0 0 1 8 0v6a4 4 0 0 1-8 0ZM5 11v1a7 7 0 0 0 14 0v-1M12 19v3',
 spark:'M10 3c1 7 2 8 8 9-6 1-7 2-8 9-1-7-2-8-8-9 6-1 7-2 8-9ZM19 2v5M16.5 4.5h5M19 17v4M17 19h4',
 flag:'M5 22V4c5-5 9 5 15 0v10c-6 5-10-5-15 0',
 check:'M4 13l5 5L21 6',close:'M6 6l12 12M18 6 6 18',more:'M9 5l7 7-7 7',
 play:'M7 4v16l13-8Z',pause:'M6 5h4v14H6ZM15 5h4v14h-4Z',
 down:'M5 9l7 7 7-7',pin:'M12 22s8-8 8-13a8 8 0 1 0-16 0c0 5 8 13 8 13Zm3-13a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
 translate:'M2 5h12M8 2v3M12 5c-1 5-4 9-9 12M5 8c1 2 3 5 6 7M13 21l4.5-11L22 21M15 17h5',
 bookmark:'M6 3h12a1 1 0 0 1 1 1v17l-7-5-7 5V4a1 1 0 0 1 1-1Z',
 mute:"M3 3l18 18M8 8v4a4 4 0 0 0 6.8 2.8M10 2.5A4 4 0 0 1 16 6v4M5 11v1a7 7 0 0 0 11 5.75M19 11v1q0 1-.4 2M12 19v3",
 send:"M12 20V4M5 11l7-7 7 7", captions:"M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M6 10h7m3 0h2M6 14h2m3 0h7",
 edit:"M4 16l12-12q1-1 2 0l2 2q1 1 0 2L8 20l-5 1ZM14 6l4 4",
 headset:"M3 15v-3a9 9 0 0 1 18 0v3M3 13h4v7H5a2 2 0 0 1-2-2ZM21 13h-4v7h2a2 2 0 0 0 2-2Z",
 end:"M4 6h16v12H4Z", trash:"M4 6h16M6 6l1 15h10l1-15M9 6V3h6v3M10 10v7M14 10v7",
 stop:'M6 6h12v12H6Z'
}
export const ico=(k,n=20,fill=false)=>`<svg aria-hidden="true" viewBox="0 0 24 24" width="${n}" height="${n}" stroke="currentColor" fill="${fill?'currentColor':'none'}" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round"><path d="${symbols[k]}"/></svg>`
