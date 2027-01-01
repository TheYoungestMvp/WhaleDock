const path=require('node:path'),fs=require('node:fs'),{spawnSync}=require('node:child_process'),{pathToFileURL}=require('node:url')
const root=path.dirname(__dirname)
const browser = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
].find(file => file && fs.existsSync(file))
if (!browser) throw Error('Set CHROME_PATH to an installed Chromium executable.')
const page=(name,width,height,url)=>{
 const tmp=fs.mkdtempSync(path.join(__dirname,'shoot-profile-'))
 const [file,args]=url.split('?')
 const pageURL=pathToFileURL(path.join(root,file))
 if(args)pageURL.search=args
 const img=path.resolve(root,name)
 if(path.relative(root,img).startsWith('..')||!img.endsWith('.png')) throw new Error('Unexpected file path')
 fs.mkdirSync(path.dirname(img),{recursive:true})
 try{
 let r=spawnSync(browser,['--headless','--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND','--disable-gpu','--hide-scrollbars','--disable-extensions','--disable-sync','--no-first-run','--no-default-browser-check','--user-data-dir='+tmp,'--force-device-scale-factor=1','--window-size='+width+','+height,'--virtual-time-budget=3600','--screenshot='+img,pageURL.href],{cwd:root,encoding:'utf8',windowsHide:true,timeout:45000})
 if(r.status!==0||!fs.existsSync(img))throw Error(r.stderr?.slice(-550))
 console.log(name,fs.statSync(img).size)
 }finally{
 const actual=fs.realpathSync(tmp)
 if(path.dirname(actual)===fs.realpathSync(__dirname)&&path.basename(actual).startsWith('shoot-profile-')&&tmp===actual) fs.rmSync(actual,{recursive:true,force:true,maxRetries:4,retryDelay:250})
 }
}
switch(process.argv[2]){
 case 'board':page('六版同看.png',1440,1080,'compare.html');break
 case 'test':page('qa/desktop.png',1366,900,'index.html?style=F');page('qa/small.png',390,950,'qa/frame.html');break
 case 'all':for(let id of 'ABCDEF')page('界面预览/'+id+'.png',1366,900,'index.html?style='+id);break
 case 'states':page('qa/dark.png',1366,900,'index.html?style=E&mode=2&theme=dark'); page('qa/first.png',1366,900,'index.html?style=A&mode=0');break
}
