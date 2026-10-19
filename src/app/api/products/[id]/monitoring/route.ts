import { isUuid } from '@/lib/validation/ids';
import { AppError } from '@/lib/api/errors';
import { apiRoute } from '@/lib/api/handler';
import { monitoringFor, monitoringHistory } from '@/lib/services/monitoring/service';
import { summarise, WINDOWS, type Window } from '@/lib/monitoring/engine';
export const GET=apiRoute<{id:string}>(async ({req,user,params})=>{
  if(!isUuid(params.id))throw new AppError('NOT_FOUND','Product not found.');
  const raw=req.nextUrl.searchParams.get('window')??'30D';
  const window:Window=Object.hasOwn(WINDOWS,raw)?raw as Window:'30D';
  const offset=Math.min(10000,Math.max(0,Math.floor(Number(req.nextUrl.searchParams.get('offset'))||0)));
  const [rows,summaries]=await Promise.all([monitoringHistory(user.id,params.id,offset),monitoringFor(user.id,[params.id],new Date(),window)]);
  return {summary:summaries.get(params.id)??summarise([],new Date(),window),history:rows.slice(0,20),nextOffset:rows.length>20?offset+20:null};
});
