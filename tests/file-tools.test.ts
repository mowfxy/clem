import {test} from 'node:test';
import assert from 'node:assert/strict';
import {distinctNames,fileTool,fileToolsGuide,findFile,readFile,relevantPages,searchFiles,READ_LIMIT,type LibraryFile} from '../core/file-tools.ts';

const lecture=(n:number,pages:string[])=>({name:`Lecture_0${n}.pdf`,text:pages.map((p,i)=>`\n[Lecture_0${n}.pdf, page ${i+1}]\n${p}\n`).join('')});
const files:LibraryFile[]=[
  lecture(1,['Cells are the unit of life.','Mitochondria make ATP by oxidative phosphorylation.']),
  lecture(3,['Enzymes lower activation energy.','Michaelis-Menten kinetics: v = Vmax[S]/(Km+[S]).','Competitive inhibition raises the apparent Km.']),
  {name:'src/app.ts',text:'export const answer = 42;\n'.repeat(5),kind:'folder'},
];

test('files are found by exact name, path tail, partial name or "lecture 3"',()=>{
  assert.equal(findFile(files,'Lecture_01.pdf')?.name,'Lecture_01.pdf');
  assert.equal(findFile(files,'lecture_03.PDF')?.name,'Lecture_03.pdf');
  assert.equal(findFile(files,'app.ts')?.name,'src/app.ts');
  assert.equal(findFile(files,'lecture 3')?.name,'Lecture_03.pdf');
  assert.equal(findFile(files,'Lecture'),undefined,'ambiguous names match nothing');
});

test('reading a page starts at its marker and says what comes next',()=>{
  const page=readFile(files,{file:'Lecture_03.pdf',page:2}) as any;
  assert.match(page.text,/^\[Lecture_03\.pdf, page 2\]\nMichaelis/);
  assert.equal(page.complete,'This is the end of the file.');
  assert.match((readFile(files,{file:'Lecture_03.pdf',page:9}) as any).error,/has 3 pages/);
  const whole=readFile(files,{file:'Lecture_01.pdf'}) as any;
  assert.equal(whole.complete,'This is the whole file.');
  assert.match((readFile(files,{file:'nope.pdf'}) as any).error,/No file named/);
});

test('a long file is read in parts that join up exactly',()=>{
  const big:LibraryFile={name:'big.txt',text:Array.from({length:9000},(_,i)=>`line ${i} of the long file`).join('\n')};
  let from=0,joined='',parts=0;
  for(;;){const part=readFile([big],{file:'big.txt',from}) as any;assert.ok(part.text.length<=READ_LIMIT);joined+=part.text;parts++;if(!part.next)break;from=part.next.from;}
  assert.equal(joined,big.text);assert.ok(parts>1);
});

test('search ranks the passage with the rare words and gives its page',()=>{
  const found=searchFiles(files,{query:'competitive inhibition Km'}) as any;
  assert.equal(found.results[0].file,'Lecture_03.pdf');
  assert.equal(found.results[0].page,3);
  assert.deepEqual(found.results[0].read,{action:'read',file:'Lecture_03.pdf',from:found.results[0].from});
  assert.equal((searchFiles(files,{query:'ATP',file:'Lecture_03.pdf'}) as any).results.length,0);
  assert.match((searchFiles(files,{query:'  '}) as any).error,/query/);
});

test('only file actions are handled; the guide always offers finding other files, and the file tools only with files',()=>{
  assert.equal(fileTool(files,{action:'pdf'}),undefined);
  assert.equal((fileTool(files,{action:'files'}) as any).files.length,3);
  assert.equal((fileTool(files,{action:'files'}) as any).files[1].pages,3);
  assert.match(fileToolsGuide([]),/"action":"find"/);
  assert.doesNotMatch(fileToolsGuide([]),/"action":"read"/);
  assert.match(fileToolsGuide(files),/"action":"attach"/);
  assert.match(fileToolsGuide(files),/"action":"read"/);
});

test('page markers work for names with brackets, and quoted marker text in a page is not a page',()=>{
  const odd:LibraryFile={name:'Notes [final].pdf',text:'\n[Notes [final].pdf, page 1]\nSee the note ", page 2]\n" above.\n\n[Notes [final].pdf, page 2]\nSecond page about enzymes.\n'};
  assert.equal((fileTool([odd],{action:'files'}) as any).files[0].pages,2);
  assert.match((readFile([odd],{file:'Notes [final].pdf',page:2}) as any).text,/^\[Notes \[final\]\.pdf, page 2\]\nSecond page/);
  assert.equal((searchFiles([odd],{query:'enzymes'}) as any).results[0].page,2);
});

test('same-named files are both readable, and search offsets survive letters whose lower case is longer',()=>{
  const twins=distinctNames<LibraryFile>([{name:'notes.pdf',text:'first copy'},{name:'Notes.pdf',text:'second copy'},{name:'other.txt',text:'x'}]);
  assert.deepEqual(twins.map(f=>f.name),['notes.pdf','Notes.pdf (2)','other.txt']);
  assert.equal((readFile(twins,{file:'Notes.pdf (2)'}) as any).text,'second copy');
  const turkish:LibraryFile={name:'tr.txt',text:'İİİİ '.repeat(400)+'mitochondria power'};
  const hit=(searchFiles([turkish],{query:'mitochondria'}) as any).results[0];
  assert.ok(turkish.text.slice(hit.from).includes('mitochondria'));
  assert.equal(hit.text,turkish.text.slice(hit.from,hit.from+1400));
});

test('a citation of "notes.pdf (2)" opens the second file of that name',async()=>{
  const {matchSource}=await import('../core/citations.ts');
  const stored=[{id:'a',name:'notes.pdf'},{id:'b',name:'notes.pdf'}];
  assert.equal(matchSource(stored,'notes.pdf (2)')?.id,'b');
  assert.equal(matchSource(stored,'notes.pdf')?.id,'a');
  assert.equal(matchSource([{id:'c',name:'Report (2)'}],'Report (2)')?.id,'c','a real name ending in (2) still matches itself');
});

test('a long PDF is seen by the pages a question is about, rarer words first',()=>{
  const book=lecture(9,Array.from({length:300},(_,i)=>i===141?'The Thevenin equivalent of a circuit: open-circuit voltage and Thevenin resistance.':i===220?'Norton and Thevenin are related by source transformation.':`Chapter text about circuits on page ${i+1}.`));
  const pages=relevantPages(book.text,'Explain the Thevenin equivalent of this circuit',4);
  assert.equal(pages[0],142);
  assert.ok(pages.includes(221));
  // Words on every page say nothing about where to look.
  assert.deepEqual(relevantPages(book.text,'explain the circuits please',4).length<=4,true);
  assert.deepEqual(relevantPages(book.text,'the and for',4),[]);
  assert.deepEqual(relevantPages('no page markers here','Thevenin',4),[]);
});

test('BUG-096: in a library of 400 files the last one is listed, found and read, and the request may carry them all',async()=>{
  const {requestSchema}=await import('../desktop/contracts.ts');
  const library:LibraryFile[]=Array.from({length:400},(_,i)=>({name:`Sheet ${i+1}.txt`,text:`Sheet number ${i+1}. ${i===399?'The Zeeman effect splits lines.':'Nothing special.'}`}));
  const listed=(fileTool(library,{action:'files'}) as any);
  assert.equal(listed.files.length,400);assert.equal(listed.files[399].name,'Sheet 400.txt');assert.equal(listed.more,undefined);
  assert.equal((readFile(library,{file:'Sheet 400.txt'}) as any).text,library[399].text);
  assert.equal((searchFiles(library,{query:'Zeeman'}) as any).results[0].file,'Sheet 400.txt');
  const request={action:'chat',id:crypto.randomUUID(),scope:'chat:c1',messages:[{role:'user',content:'What does the last sheet say?'}],library};
  const read=requestSchema.safeParse(request);
  assert.ok(read.success,read.success?'':JSON.stringify(read.error.issues.slice(0,3)));
  assert.equal((read.data as any).library.length,400);
  assert.equal(requestSchema.safeParse({...request,library:[...library,{name:'one more.txt',text:'x'}]}).success,false,'the limit is 400, not none');
});

test('BUG-098: with room for 20,000 characters, three long sources each give some of their text, not only the first',async()=>{
  const {sourceExcerpts}=await import('../core/source-context.ts');
  const long=(word:string)=>Array.from({length:1500},(_,i)=>`${word} paragraph ${i} explains one more point.`).join('\n');
  const sources=[{name:'One.txt',text:long('Alpha')},{name:'Two.txt',text:long('Bravo')},{name:'Three.txt',text:long('Carol')}];
  for(const focus of [[],[0]]){
    const block=sourceExcerpts(sources,'Check the answer against the notes',20_000,focus);
    assert.ok(block.length<=20_000,`${block.length} characters`);
    for(const [name,word] of [['One.txt','Alpha'],['Two.txt','Bravo'],['Three.txt','Carol']]){
      assert.ok(block.includes(`[Source: ${name}; text offset`),`${name} is in the block`);
      assert.ok(block.split(`${word} paragraph`).length>10,`${name} gives real text`);
    }
  }
});
