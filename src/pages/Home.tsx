import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, MapPin, ShieldCheck, House, Users, Sparkles, Building2, BedDouble } from 'lucide-react'
import { fetchPublishedListings, signPhotos, toDisplay, coverPhoto } from '../lib/listingData'
import type { ListingRow } from '../lib/listingData'
import type { PG } from '../types'

type HomeData = { rows: ListingRow[]; signed: Record<string, string> }

export default function Home() {
  const [data, setData] = useState<HomeData | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const rows = await fetchPublishedListings()
        const signed = await signPhotos(rows.flatMap((row) => row.photos ?? []))
        if (!cancelled) setData({ rows, signed })
      } catch {
        // The hero simply stays without a photo; the rest of the page works.
        if (!cancelled) setFailed(true)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [])

  const listings: PG[] = (data?.rows ?? []).map((row) => toDisplay(row))
  const featured = listings.slice(0, 3)
  const cities = new Set(listings.map((pg) => pg.city).filter(Boolean)).size
  const cover = data ? coverPhoto(data.rows[0], data.signed) : null
  const featuredCards = data
    ? featured.map((pg) => ({
        pg,
        cover: coverPhoto(data.rows.find((row) => row.id === pg.id) ?? { id: '', name: '' }, data.signed),
      }))
    : []

  return <div className="stack-lg">
    <section className="hero">
      <div className="hero-copy">
        <div className="eyebrow"><Sparkles size={14}/> A better way to find your place</div>
        <h1>Find a place.<br/><span>Feel at home.</span></h1>
        <p>Discover trusted PGs, compare your options, and manage everyday living — all in one place.</p>
        <Link className="button button-light" to="/find">Explore PGs <ArrowRight size={17}/></Link>
        <div className="hero-stats">
          <div><b>{listings.length}</b><small>live {listings.length === 1 ? 'listing' : 'listings'}</small></div>
          <div><b>{cities || '—'}</b><small>{cities === 1 ? 'city' : 'cities'}</small></div>
          <div><b>One home</b><small>for your PG journey</small></div>
        </div>
      </div>
      <div className="hero-visual">
        {cover
          ? <img src={cover} alt="A StayNest property"/>
          : <div className="hero-visual-empty" aria-hidden="true"><House size={44}/></div>}
        <div className="floating-chip"><ShieldCheck size={17}/> {failed ? 'Listings load when you are online' : 'Live listings, straight from owners'}</div>
      </div>
    </section>

    <section>
      <div className="section-head">
        <div><p className="eyebrow">GET STARTED</p><h2>What brings you here?</h2><p className="muted">Your accommodation journey starts with the right path.</p></div>
      </div>
      <div className="choice-grid">
        <Link to="/find" className="choice-card">
          <div className="choice-icon purple"><House/></div>
          <h3>I'm looking for a PG</h3>
          <p>Search by city, college, workplace or locality. Compare rooms, facilities and prices.</p>
          <span>Find accommodation <ArrowRight size={16}/></span>
        </Link>
        <Link to="/resident" className="choice-card">
          <div className="choice-icon green"><Users/></div>
          <h3>I'm already living in a PG</h3>
          <p>Manage laundry bookings, food updates, maintenance and your PG's everyday services.</p>
          <span>Open resident dashboard <ArrowRight size={16}/></span>
        </Link>
        <Link to="/owner/apply" className="choice-card">
          <div className="choice-icon orange"><Building2/></div>
          <h3>I own or manage a PG</h3>
          <p>Apply for owner access. Our team verifies your property before the owner workspace unlocks.</p>
          <span>Start owner onboarding <ArrowRight size={16}/></span>
        </Link>
      </div>
    </section>

    <section>
      <div className="section-head">
        <div>
          <p className="eyebrow">DISCOVER</p>
          <h2>Places to feel at home</h2>
          <p className="muted">{data ? 'Published properties, updated live.' : 'Loading published properties…'}</p>
        </div>
        <Link className="text-button" to="/find">View all PGs <ArrowRight size={16}/></Link>
      </div>

      {data && featured.length === 0 ? (
        <div className="empty-state">
          <b>No properties are published yet.</b>
          <p className="muted">Published PGs appear here as soon as owners add them.</p>
        </div>
      ) : (
        <div className="listing-grid">
          {(data ? featuredCards : [null, null, null]).map((item, index) => item ? (
            <Link to={`/pg/${item.pg.id}`} className="pg-card" key={item.pg.id}>
              {item.cover
                ? <img src={item.cover} alt={item.pg.name} loading="lazy"/>
                : <div className="pg-card-noimage" aria-hidden="true"><MapPin size={26}/></div>}
              <div className="pg-card-body">
                <div className="card-tags">
                  <span>{item.pg.gender}</span>
                  <span>{item.pg.roomType}</span>
                  {item.pg.food && <span>Meals</span>}
                </div>
                <h3>{item.pg.name}</h3>
                <p className="muted"><MapPin size={14}/> {item.pg.area}, {item.pg.city}</p>
                <div className="card-bottom">
                  <b>{item.pg.rent > 0 ? `₹${item.pg.rent.toLocaleString('en-IN')}` : 'Rent not set'}<small>/ month</small></b>
                  <span><BedDouble size={13}/> {item.pg.availableBeds} beds</span>
                </div>
              </div>
            </Link>
          ) : (
            <div className="pg-card skeleton-card" key={index} aria-hidden="true">
              <div className="skeleton sk-img"/>
              <div className="pg-card-body"><div className="skeleton sk-line"/><div className="skeleton sk-line short"/></div>
            </div>
          ))}
        </div>
      )}
    </section>

    <div className="demo-note"><Sparkles size={16}/> Authentication, owner publishing and public listings are live on Supabase — everything you see here comes from the database.</div>
  </div>
}
