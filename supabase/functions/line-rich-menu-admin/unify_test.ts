import { retirementPlan, syncAndRetireLegacyMenus } from './unify.ts'
const id=(n:string)=>'richmenu-'+n.repeat(32)
const work=id('a'), legacy=id('b'), manage=id('c'), visitor=id('d')
const own={organization_id:'org',line_staff_rich_menu_id:work,line_visitor_rich_menu_id:visitor,line_admin_work_rich_menu_id:legacy,line_admin_manage_rich_menu_id:manage,line_admin_work_alias_id:'admin_work',line_admin_manage_alias_id:'admin_manage'}
function equal(a:unknown,b:unknown){if(JSON.stringify(a)!==JSON.stringify(b))throw Error('unexpected result '+JSON.stringify(a))}
function fixture(failLink=false,other=false){
 const calls:string[]=[];let updated=false
 const settings=[own,...(other?[{...own,organization_id:'other'}]:[])]
 const q:any={select:()=>q,eq:()=>q,not:()=>q,update:()=>{updated=true;return q},maybeSingle:async()=>({data:{organization_id:'org'}})}
 const profiles={select:()=>profiles,eq:()=>profiles,not:async()=>({data:[{line_user_id:'owner'},{line_user_id:'staff'},{line_user_id:'admin'}],count:3})}
 const admin={from:(table:string)=>table==='profiles'?profiles:{
  select:async()=>({data:settings,count:settings.length}),update:q.update
 }}
 const request:typeof fetch=async(input,init)=>{
  const p=String(input).replace('https://api.line.me/v2/bot/',''),m=init?.method??'GET';calls.push(m+' '+p)
  if(p==='user/all/richmenu')return Response.json({richMenuId:visitor})
  if(p==='richmenu/alias/admin_work'&&m==='GET')return Response.json({richMenuId:legacy})
  if(p==='richmenu/alias/admin_manage'&&m==='GET')return Response.json({richMenuId:manage})
  if(p.startsWith('user/') && m==='GET')return Response.json({richMenuId:work})
  if(failLink && p.includes('user/staff/')&&m==='POST')return new Response('',{status:500})
  return Response.json({})
 }
 return {admin,request,calls,get updated(){return updated}}
}
Deno.test('legacy menus cannot overlap shared or foreign menus',()=>{
 equal(retirementPlan([own],'org'),{work,old:[legacy,manage],aliases:['admin_work','admin_manage']})
 for (const rows of [[{...own,line_admin_work_rich_menu_id:work}],[own,{...own,organization_id:'other'}]]) {
  let rejected=false;try{retirementPlan(rows,'org')}catch{rejected=true}equal(rejected,true)
 }
})
Deno.test('all active roles receive same existing work menu before admin assets are deleted',async()=>{
 const f=fixture()
 const result=await syncAndRetireLegacyMenus(f.admin,'token','org','actor',f.request)
 equal(result.linkedUsers,{attempted:3,linked:3})
 equal(result.retired,2)
 for(const role of ['owner','staff','admin']){
  const at=f.calls.indexOf('POST user/'+role+'/richmenu/'+work)
  if(at<0||at>f.calls.indexOf('DELETE richmenu/'+legacy))throw Error('premature delete or role excluded')
 }
 equal(f.updated,true)
 equal(f.calls.includes('DELETE richmenu/'+work),false)
 equal(f.calls.includes('DELETE richmenu/'+visitor),false)
})
Deno.test('partial link failure preserves old menu IDs and objects for explicit recovery',async()=>{
 const f=fixture(true)
 let rejected=false;try{await syncAndRetireLegacyMenus(f.admin,'token','org','actor',f.request)}catch{rejected=true}
 equal(rejected,true);equal(f.updated,false);equal(f.calls.some(c=>c.startsWith('DELETE richmenu/richmenu-')),false)
})
