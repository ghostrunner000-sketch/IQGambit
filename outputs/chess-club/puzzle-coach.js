/* Position-specific explanations using the site's local chess engine. */
(() => {
  const names={p:"pawn",n:"knight",b:"bishop",r:"rook",q:"queen",k:"king"};
  let cancelCurrent=null;
  const side=color=>color==="w"?"White":"Black";
  const action=move=>{
    if(move.san.includes("#"))return "deliver checkmate";
    if(move.promotion)return "promote the pawn to a "+names[move.promotion];
    if(move.captured)return "take the "+names[move.captured]+" on "+move.to;
    if(move.san.includes("+"))return "give check";
    if(move.san.startsWith("O-O"))return "castle";
    return "move the "+names[move.piece]+" to "+move.to;
  };
  function explain(frame,pv,Chess,moveFromUciOn){
    let text=frame.explanation;
    try{
      const position=new Chess(frame.fen);
      const reply=moveFromUciOn(position,pv?.[0]);
      if(!reply)return text;
      const only=position.moves().length===1,replySide=side(reply.color);
      position.move({from:reply.from,to:reply.to,promotion:reply.promotion});
      const follow=moveFromUciOn(position,pv?.[1]);
      if(follow){
        const replyAction=action(reply);
        const clause=reply.captured&&!reply.san.includes("#")
          ? replySide+"’s "+names[reply.piece]+" takes the "+names[reply.captured]+" on "+reply.to
          : replySide+" "+replyAction.replace(/^move /,"moves ").replace(/^give /,"gives ").replace(/^castle/,"castles").replace(/^promote /,"promotes ").replace(/^deliver /,"delivers ");
        text+=" If "+clause+", "+side(follow.color)+" can "+action(follow)+"."+
          (only?" That was the only legal reply.":"");
      }else{
        text+=" "+(only?"The only legal reply is ":"A possible reply is ")+replySide+"’s "+names[reply.piece]+" move to "+reply.to+".";
      }
    }catch(error){}
    return text;
  }
  function cancel(){if(cancelCurrent)cancelCurrent()}
  function analyze(fen){
    cancel();
    if(!navigator.onLine||location.protocol==="file:"||typeof Worker==="undefined")return Promise.resolve(null);
    return new Promise(resolve=>{
      let worker,timer,done=false,pv=null;
      const finish=value=>{
        if(done)return;
        done=true;clearTimeout(timer);if(worker)worker.terminate();
        if(cancelCurrent===abort)cancelCurrent=null;
        resolve(value);
      };
      const abort=()=>finish(null);
      cancelCurrent=abort;
      try{
        worker=new Worker(new URL("./engine/stockfish/stockfish-19-lite-single.js",document.baseURI));
        timer=setTimeout(abort,5000);
        worker.onerror=abort;
        worker.onmessage=event=>{
          const line=String(event.data||"").trim();
          if(line==="uciok")worker.postMessage("isready");
          else if(line==="readyok"){
            clearTimeout(timer);timer=setTimeout(()=>finish(pv),1600);
            worker.postMessage("position fen "+fen);
            worker.postMessage("go movetime 350");
          }else if(line.startsWith("info ")){
            const match=line.match(/\bpv ((?:[a-h][1-8][a-h][1-8][qrbn]?\s*)+)/);
            if(match)pv=match[1].trim().split(/\s+/);
          }else if(line.startsWith("bestmove "))finish(pv);
        };
        worker.postMessage("uci");
      }catch(error){abort()}
    });
  }
  window.IQPuzzleCoach={analyze,explain,cancel};
})();
