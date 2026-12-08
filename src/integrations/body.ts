import {HttpError,MAX_BODY_BYTES} from '../http';
export async function limitedText(request:Request):Promise<string>{
  if(Number(request.headers.get('content-length'))>MAX_BODY_BYTES)throw new HttpError(413,'Request too large.');
  const reader=request.body?.getReader();if(!reader)return '';
  const chunks:Uint8Array[]=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
    if(size>MAX_BODY_BYTES){await reader.cancel();throw new HttpError(413,'Request too large.');}chunks.push(value);
  }
  const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  return new TextDecoder().decode(bytes);
}
