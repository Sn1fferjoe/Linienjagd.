import {interpret} from './ai.mjs'

// Stream real stages and one complete, validated proposal. No partial command
// can reach the executor. No transcript, account or GPS data goes in storage.
export function proposalStream(text,env){
  const encoder=new TextEncoder()
  return new Response(new ReadableStream({
    async start(controller){
      const send=data=>controller.enqueue(encoder.encode(JSON.stringify(data)+'\n'))
      send({stage:'interpret'})
      let commands
      try{commands=await interpret(text,env,true)}catch{}
      if(controller.desiredSize!==null){
        send(commands?{commands}:{stage:'unavailable'})
        controller.close()
      }
    }
  }),{headers:{'Content-Type':'application/x-ndjson','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
}
