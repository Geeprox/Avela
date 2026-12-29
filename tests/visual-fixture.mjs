export function keepVisual(payload) {
  const forecast=payload.text.format.schema.properties.background
  const answer=forecast ?
    {change:'keep',brief:'',background:{change:'keep',view:''},highlight:'',opportunity:''} :
    {change:'keep',material:null,opportunity:''}
  return Response.json({output:[{type:'message',role:'assistant',
    content:[{type:'output_text',text:JSON.stringify(answer)}]}]})
}

export function emptyPreparation(payload) {
  if(payload.text?.format?.name==='avela_coach')
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'{"ideas":[]}'}]}]})
  if(payload.text?.format?.name!=='avela_scenario' ||
    !Array.isArray(JSON.parse(payload.input[0].content).recentTitles))return
  const plain={title:'',place:'',role:'',situation:''}
  return Response.json({output:[{type:'message',role:'assistant',content:[
    {type:'output_text',text:JSON.stringify(plain)}]}]})
}
