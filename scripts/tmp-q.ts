import { prisma } from "@/lib/prisma";
async function main(){ const p=await prisma.product.findUnique({where:{id:"cmy3faudo0003brqodffrbtwt"},select:{publishedAt:true,slug:true}}); const o=await prisma.productOffer.findFirst({where:{productId:"cmy3faudo0003brqodffrbtwt"},select:{payAtEntry:true,price:true,cancelCutoffHours:true,status:true}}); console.log(p,o); }
main().finally(()=>prisma.$disconnect());
