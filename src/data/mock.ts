import type { PG, Application } from '../types'

export const pgs: PG[] = [
  { id:'pg1', name:'Maple House Residency', area:'Sector  me  14', city:'Gurugram', distance:'1.2 km from Cyber City', rent:11500, deposit:15000, gender:'Women', roomType:'Double sharing', food:true, verified:true, availableBeds:3, image:'https://images.unsplash.com/photo-1611892440504-42a792e24d32?auto=format&fit=crop&w=1000&q=80', amenities:['Wi-Fi','AC','Laundry','Housekeeping'], description:'A bright, comfortable residence with meals, secure entry and easy access to metro and offices.' },
  { id:'pg2', name:'Urban Nest PG', area:'Sector  21', city:'Gurugram', distance:'2.8 km from Cyber City', rent:9500, deposit:10000, gender:'Co-living', roomType:'Triple sharing', food:false, verified:true, availableBeds:5, image:'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=1000&q=80', amenities:['Wi-Fi','Kitchen','Washing machine','Study desk'], description:'A practical and friendly PG with a shared kitchen and flexible room options.' },
  { id:'pg3', name:'Scholar Stay', area:'Dwarka Sector  12', city:'New Delhi', distance:'700 m from metro', rent:8500, deposit:12000, gender:'Women', roomType:'Four sharing', food:true, verified:false, availableBeds:2, image:'https://images.unsplash.com/photo-1595526114035-0d45ed16cfbf?auto=format&fit=crop&w=1000&q=80', amenities:['Meals','Wi-Fi','Cupboard','Power backup'], description:'Budget-friendly student accommodation with meal service and convenient metro access.' },
  { id:'pg4', name:'City Comfort Living', area:'Sector  43', city:'Gurugram', distance:'1.5 km from Huda City Centre', rent:14000, deposit:20000, gender:'Men', roomType:'Single sharing', food:true, verified:true, availableBeds:1, image:'https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?auto=format&fit=crop&w=1000&q=80', amenities:['AC','Meals','Laundry','Attached bathroom'], description:'Well-maintained rooms for working professionals, with meals and housekeeping.' }
]

export const applications: Application[] = [
  { id:'a1', pgName:'Maple House Residency', area:'Gurugram · Sector 14', date:'Dec 26, 2026', status:'Contacted' },
  { id:'a2', pgName:'Urban Nest PG', area:'Gurugram · Sector 21', date:'Dec 24, 2026', status:'Applied' }
]

export const residentNotices = [
  { icon:'🍱', title:'Lunch is ready', detail:'Today’s lunch is available in the dining area.', time:'12:35 PM', type:'Food' },
  { icon:'🧺', title:'Laundry slot confirmed', detail:'Saturday, 10:00–11:00 AM · Machine 2', time:'Yesterday', type:'Laundry' },
  { icon:'🔧', title:'Maintenance update', detail:'Your fan complaint has been acknowledged.', time:'Yesterday', type:'Maintenance' }
]
