const test=require('node:test'),assert=require('node:assert/strict'),React=require('react'),Renderer=require('react-test-renderer'),path=require('node:path');
const load=require('./helpers/load-tsx.cjs');global.IS_REACT_ACT_ENVIRONMENT=true;
const state={owner:'owner',preferences:{reply_locale:null,content_languages:[],region_mode:'profile',feed_country:null},locale:'fr-CA',languages:['fr-CA'],ready:true,saving:false,error:null};
const common={LANGUAGE_OPTIONS:[['en','English'],['ar','العربية'],['fr','Français']],languageName:tag=>tag};
test('web settings save language/region separately without changing account country',async()=>{
 let saved,view;const Component=load(path.join(__dirname,'../../components/LanguageRegionSettings.tsx'),{'./LanguageRegionSettings.module.css':{__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})},'react':React,'lucide-react':{Languages:'Icon'},'@/shared/localePreferences':common,'@/lib/localePreferences':{useLocalePreferences:()=>state,localePreferences:{connect:async()=>{},getSnapshot:()=>state,save:async p=>{saved=p;return true;}}},'@/lib/countries':{COUNTRIES:[{code:'FR',name:'France'}]},'@/components/Button':{__esModule:true,default:'Button'}}).default;
 await Renderer.act(async()=>{view=Renderer.create(React.createElement(Component));});try{
 await Renderer.act(async()=>view.root.findAllByType('select')[0].props.onChange({target:{value:'ar'}}));
 await Renderer.act(async()=>view.root.findAllByType('select')[1].props.onChange({target:{value:'custom'}}));
 await Renderer.act(async()=>view.root.findAllByType('select')[2].props.onChange({target:{value:'FR'}}));
 await Renderer.act(async()=>view.root.findByType('Button').props.onClick());assert.equal(saved.reply_locale,'ar');assert.equal(saved.feed_country,'FR');assert.equal(saved.region_mode,'custom');assert.ok(!('country_code'in saved));
 }finally{await Renderer.act(async()=>view.unmount());}
});
test('native settings select language and feed region through the same saved contract',async()=>{
 let saved,view;const Component=load(path.join(__dirname,'../components/LanguageRegionSettings.tsx'),{
 'react':React,'react-native':{Text:'Text',TextInput:'Input',View:'View'},'expo-linear-gradient':{LinearGradient:'Gradient'},'@/components/SpringPressable':{SpringPressable:'Pressable'},'@/components/Sheet':{Sheet:'Sheet'},'@/components/ui/CountryPickerSheet':{CountryPickerSheet:'CountryPicker'},'@/lib/localePreferences':{useLocalePreferences:()=>state,localePreferences:{connect:async()=>{},getSnapshot:()=>state,save:async p=>{saved=p;return true;}}},'../../shared/localePreferences':common,'@/lib/theme':{COLORS:{text:'#111',muted:'#555',contrast:'#fff'},GRADIENT_COLORS:['cyan','purple'],useStyles:fn=>fn()},'@/lib/countries':{countryNameFromCode:()=> 'France'},
 }).LanguageRegionSettings;
 await Renderer.act(async()=>{view=Renderer.create(React.createElement(Component));});
 const button=label=>view.root.findAllByType('Pressable').find(p=>p.findAllByType('Text').some(t=>t.children.join('')===label));
 try{await Renderer.act(async()=>button('Translation & AI language').props.onPress());await Renderer.act(async()=>button('العربية').props.onPress());await Renderer.act(async()=>view.root.findByType('CountryPicker').props.onSelect({code:'FR',name:'France'}));await Renderer.act(async()=>button('Save language & region').props.onPress());assert.equal(saved.reply_locale,'ar');assert.equal(saved.feed_country,'FR');assert.equal(saved.region_mode,'custom');assert.ok(!('country_code'in saved));}finally{await Renderer.act(async()=>view.unmount());}
});
