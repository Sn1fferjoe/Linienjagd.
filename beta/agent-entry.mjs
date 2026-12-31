import {AIChatAgent} from '@cloudflare/ai-chat'
import {getAgentByName} from 'agents'
import app from './worker.mjs'
import {proposalStream} from './assist-stream.mjs'

// The public gateway owns validation and rate limits. Forward only the text.
// No WebSocket, automatic SDK chat persistence, RPC or message history route.
export class Assist extends AIChatAgent {
  onRequest(request){
    if(request.method!=='POST'||new URL(request.url).pathname!=='/proposal')return new Response(null,{status:404})
    return request.text().then(text=>proposalStream(text,this.env))
  }
}
export default {
  fetch(request,env){
    return app.fetch(request,env,env.ASSIST?async (name,text)=>{
      const agent=await getAgentByName(env.ASSIST,name)
      return agent.fetch(new Request('https://internal/proposal',{method:'POST',body:text}))
    }:null)
  }
}
