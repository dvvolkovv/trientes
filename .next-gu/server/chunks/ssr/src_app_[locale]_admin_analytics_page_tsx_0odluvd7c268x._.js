module.exports=[597408,a=>{"use strict";var b=a.i(907997);a.i(570396);var c=a.i(673727),d=a.i(409314),e=a.i(897332),f=a.i(332776),g=a.i(766518),h=a.i(251323),i=a.i(807993);let j={"24h":24,"7d":168,"30d":720};function k(a){return a.toLocaleString("en-US")}async function l({params:a,searchParams:o}){let{locale:p}=await a,{w:q}=await o;(0,e.f)(p),(await (0,d.u)()).ok||(0,c.redirect)(`/${p}/admin/queues`);let r=await (0,f.f)("admin.analytics"),s=await (0,f.f)("common"),t="7d"===q||"30d"===q?q:"24h",u=new Date(Date.now()-60*j[t]*6e4),[v,w,x,y,z,A,B]=await Promise.all([g.f.pageView.count({where:{createdAt:{gte:u}}}),g.f.pageView.findMany({where:{createdAt:{gte:u},sessionId:{not:null}},select:{sessionId:!0},distinct:["sessionId"]}),g.f.$queryRaw`
      SELECT "path", COUNT(*)::bigint AS n
      FROM "PageView"
      WHERE "createdAt" >= ${u}
      GROUP BY "path"
      ORDER BY n DESC
      LIMIT 20
    `,g.f.$queryRaw`
      SELECT "referrer", COUNT(*)::bigint AS n
      FROM "PageView"
      WHERE "createdAt" >= ${u} AND "referrer" IS NOT NULL
      GROUP BY "referrer"
      ORDER BY n DESC
      LIMIT 15
    `,g.f.$queryRaw`
      SELECT "country", COUNT(*)::bigint AS n
      FROM "PageView"
      WHERE "createdAt" >= ${u} AND "country" IS NOT NULL
      GROUP BY "country"
      ORDER BY n DESC
      LIMIT 15
    `,g.f.$queryRaw`
      SELECT "locale", COUNT(*)::bigint AS n
      FROM "PageView"
      WHERE "createdAt" >= ${u} AND "locale" IS NOT NULL
      GROUP BY "locale"
      ORDER BY n DESC
      LIMIT 15
    `,g.f.$queryRaw`
      SELECT date_trunc('hour', "createdAt") AS bucket, COUNT(*)::bigint AS n
      FROM "PageView"
      WHERE "createdAt" >= ${u}
      GROUP BY bucket
      ORDER BY bucket ASC
    `]),C=w.length,D=B.length>0?Math.max(...B.map(a=>Number(a.n))):1;return(0,b.jsxs)(b.Fragment,{children:[(0,b.jsx)(h.f,{locale:p,active:"analytics"}),(0,b.jsxs)("header",{className:"mb-8",children:[(0,b.jsx)("div",{className:"num text-[11px] uppercase tracking-[0.3em] text-muted mb-3",children:s("kicker.admin")}),(0,b.jsx)("h1",{className:"text-[40px] md:text-[48px] font-bold tracking-[-0.03em] mb-2",children:r("title")}),(0,b.jsx)("p",{className:"text-muted",children:r("subtitle")})]}),(0,b.jsx)(i.f,{groups:[["24h","7d","30d"].map(a=>({key:a,href:"24h"===a?"?":`?w=${a}`,label:a,active:t===a}))]}),(0,b.jsxs)("div",{className:"grid grid-cols-2 gap-4 mb-8",children:[(0,b.jsx)(m,{label:r("totalViews"),value:k(v)}),(0,b.jsx)(m,{label:r("uniqueSessions"),value:k(C)})]}),(0,b.jsxs)("section",{className:"bg-card border border-hairline rounded-[16px] p-4 mb-8",children:[(0,b.jsx)("h2",{className:"text-sm font-semibold uppercase tracking-wider text-muted mb-3",children:r("timeline")}),0===B.length?(0,b.jsx)("p",{className:"text-muted text-sm",children:r("empty")}):(0,b.jsx)("div",{className:"flex items-end gap-px h-32 sm:gap-[2px]",children:B.map((a,c)=>{let d=Number(a.n),e=Math.max(2,Math.round(d/D*128));return(0,b.jsx)("div",{title:`${a.bucket.toISOString().slice(0,16)}: ${d}`,style:{height:`${e}px`},className:"flex-1 min-w-px sm:min-w-[2px] bg-accent/70 rounded-sm"},c)})})]}),(0,b.jsxs)("div",{className:"grid lg:grid-cols-2 gap-6",children:[(0,b.jsx)(n,{title:r("topPaths"),rows:x.map(a=>({label:a.path,n:Number(a.n)}))}),(0,b.jsx)(n,{title:r("topReferrers"),rows:y.map(a=>({label:a.referrer,n:Number(a.n)}))}),(0,b.jsx)(n,{title:r("topCountries"),rows:z.map(a=>({label:a.country,n:Number(a.n)}))}),(0,b.jsx)(n,{title:r("topLocales"),rows:A.map(a=>({label:a.locale,n:Number(a.n)}))})]})]})}function m({label:a,value:c}){return(0,b.jsxs)("div",{className:"bg-card border border-hairline rounded-[16px] p-5",children:[(0,b.jsx)("div",{className:"text-[11px] uppercase tracking-wider text-muted",children:a}),(0,b.jsx)("div",{className:"text-[40px] font-bold tracking-[-0.03em] mt-1",children:c})]})}function n({title:a,rows:c}){let d=c.reduce((a,b)=>a+b.n,0)||1;return(0,b.jsxs)("div",{className:"bg-card border border-hairline rounded-[16px] p-4 min-w-0",children:[(0,b.jsx)("h2",{className:"text-sm font-semibold uppercase tracking-wider text-muted mb-3",children:a}),0===c.length?(0,b.jsx)("p",{className:"text-muted text-sm",children:"—"}):(0,b.jsx)("ul",{className:"space-y-1.5",children:c.map((a,c)=>(0,b.jsxs)("li",{className:"relative",children:[(0,b.jsxs)("div",{className:"flex items-center justify-between text-sm gap-3 min-w-0",children:[(0,b.jsx)("span",{className:"truncate min-w-0",children:a.label}),(0,b.jsx)("span",{className:"num text-muted shrink-0",children:k(a.n)})]}),(0,b.jsx)("div",{className:"h-1 rounded bg-accent/30 mt-1",style:{width:`${a.n/d*100}%`}})]},c))})]})}a.s(["default",0,l,"dynamic",0,"force-dynamic"])},519243,function(a){a.n(a.i(597408))}];

//# sourceMappingURL=src_app_%5Blocale%5D_admin_analytics_page_tsx_0odluvd7c268x._.js.map