import { useEffect, useMemo, useState } from 'react'
import { Search, SlidersHorizontal, MapPin, BedDouble, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { fetchPublishedListings, signPhotos, toDisplay, coverPhoto } from '../lib/listingData'
import type { ListingRow } from '../lib/listingData'

const BUDGETS = [
  { label: 'Any budget', max: Infinity },
  { label: 'Under ₹8,000', max: 8000 },
  { label: 'Under ₹10,000', max: 10000 },
  { label: 'Under ₹15,000', max: 15000 },
  { label: 'Under ₹20,000', max: 20000 },
]

const GENDERS = ['All', 'Women', 'Men', 'Co-living'] as const

/** Listings without a usable rent sort to the end instead of the top. */
function rentKey(pg: { rent: number }): number {
  return pg.rent > 0 ? pg.rent : Number.MAX_SAFE_INTEGER
}

export default function FindPG() {
  const [rows, setRows] = useState<ListingRow[]>([])
  const [signed, setSigned] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [query, setQuery] = useState('')
  const [budget, setBudget] = useState('Any budget')
  const [gender, setGender] = useState<(typeof GENDERS)[number]>('All')
  const [amenity, setAmenity] = useState('All amenities')

  async function load() {
    setLoading(true)
    setLoadError(null)
    try {
      const listings = await fetchPublishedListings()
      const urls = await signPhotos(listings.flatMap((row) => row.photos ?? []))
      setRows(listings)
      setSigned(urls)
    } catch (err) {
      setRows([])
      setSigned({})
      setLoadError(err instanceof Error ? err.message : 'We could not load properties right now.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [])

  // Each card keeps its raw row so room counts and photos come from the
  // same record that produced the display values.
  const cards = useMemo(
    () => rows.map((row) => ({ row, pg: toDisplay(row) })),
    [rows]
  )

  // Amenities offered by the real data — the filter list is never hardcoded.
  const amenityOptions = useMemo(() => {
    const set = new Set<string>()
    cards.forEach(({ pg }) => pg.amenities.forEach((item) => item && set.add(item)))
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [cards])

  const budgetMax = BUDGETS.find((option) => option.label === budget)?.max ?? Infinity

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return cards
      .filter(({ pg }) => {
        const haystack = `${pg.name} ${pg.area} ${pg.city} ${pg.description}`.toLowerCase()
        if (needle && !haystack.includes(needle)) return false
        if (budgetMax !== Infinity && (pg.rent <= 0 || pg.rent > budgetMax)) return false
        if (gender !== 'All' && pg.gender !== gender) return false
        if (amenity !== 'All amenities' && !pg.amenities.includes(amenity)) return false
        return true
      })
      .sort((a, b) => rentKey(a.pg) - rentKey(b.pg))
  }, [cards, query, budgetMax, gender, amenity])

  const hasFilters = Boolean(query.trim()) || budget !== 'Any budget' || gender !== 'All' || amenity !== 'All amenities'

  function clearFilters() {
    setQuery('')
    setBudget('Any budget')
    setGender('All')
    setAmenity('All amenities')
  }

  return (
    <div className="stack-lg">
      <section className="page-intro">
        <p className="eyebrow">YOUR NEXT CHAPTER</p>
        <h1>Find a PG that fits <span>your life.</span></h1>
        <p className="muted">Search by area, college, workplace or city. Compare the details that matter to you.</p>
      </section>

      <div className="search-panel">
        <div className="search-field">
          <Search size={19} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search city, locality, college or workplace..."
            aria-label="Search properties"
          />
        </div>
        <div className="filter-field">
          <SlidersHorizontal size={17} />
          <select
            className="budget-select"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            aria-label="Monthly rent budget"
          >
            {BUDGETS.map((option) => <option key={option.label}>{option.label}</option>)}
          </select>
        </div>
        <div className="filter-field">
          <select
            className="budget-select"
            value={gender}
            onChange={(e) => setGender(e.target.value as (typeof GENDERS)[number])}
            aria-label="Gender preference"
          >
            {GENDERS.map((option) => (
              <option key={option} value={option}>{option === 'All' ? 'All genders' : option}</option>
            ))}
          </select>
        </div>
        <div className="filter-field">
          <select
            className="budget-select"
            value={amenity}
            onChange={(e) => setAmenity(e.target.value)}
            aria-label="Amenity"
          >
            <option>All amenities</option>
            {amenityOptions.map((option) => <option key={option}>{option}</option>)}
          </select>
        </div>
      </div>

      {loadError && (
        <div className="profile-alert error">
          <b>{loadError}</b>
          <p>Check your connection and try again.</p>
          <button className="button button-outline" onClick={() => void load()}>
            <RefreshCw size={15} /> Try again
          </button>
        </div>
      )}

      {loading && (
        <div className="listing-grid" aria-busy="true" aria-label="Loading properties">
          {[0, 1, 2].map((i) => <div className="pg-card skeleton-card" key={i}><div className="skeleton sk-img" /><div className="pg-card-body"><div className="skeleton sk-line" /><div className="skeleton sk-line short" /><div className="skeleton sk-line" /></div></div>)}
        </div>
      )}

      {!loading && !loadError && (
        <>
          <div className="section-head">
            <div>
              <p className="eyebrow">LIVE LISTINGS</p>
              <h2>{filtered.length} {filtered.length === 1 ? 'property' : 'properties'} available</h2>
              <p className="muted">Published by owners on StayNest — straight from the database.</p>
            </div>
            {hasFilters && (
              <button className="text-button" onClick={clearFilters}>Clear filters</button>
            )}
          </div>

          {filtered.length === 0 ? (
            <div className="empty-state">
              <b>{cards.length === 0 ? 'No properties are published yet.' : 'No properties match these filters.'}</b>
              <p className="muted">
                {cards.length === 0
                  ? 'New PGs appear here as soon as owners publish them.'
                  : 'Try widening your budget or removing a filter.'}
              </p>
              {hasFilters && cards.length > 0 && (
                <button className="button button-outline" onClick={clearFilters}>Clear filters</button>
              )}
            </div>
          ) : (
            <div className="listing-grid">
              {filtered.map(({ row, pg }) => {
                const cover = coverPhoto(row, signed)
                return (
                  <Link to={`/pg/${pg.id}`} className="pg-card" key={pg.id}>
                    {cover ? (
                      <img src={cover} alt={pg.name} loading="lazy" />
                    ) : (
                      <div className="pg-card-noimage" aria-hidden="true"><MapPin size={26} /></div>
                    )}
                    <div className="pg-card-body">
                      <div className="card-tags">
                        <span>{pg.gender}</span>
                        <span>{pg.roomType}</span>
                        {pg.food && <span>Meals</span>}
                      </div>
                      <h3>{pg.name}</h3>
                      <p className="muted"><MapPin size={14} /> {pg.area}, {pg.city}</p>
                      <div className="card-bottom">
                        <b>{pg.rent > 0 ? `₹${pg.rent.toLocaleString('en-IN')}` : 'Rent not set'}<small>/ month</small></b>
                        <span><BedDouble size={13} /> {pg.availableBeds} beds · {row.rooms?.length ?? 0} rooms</span>
                      </div>
                    </div>
                  </Link>
                )
              })}
            </div>
          )}
        </>
      )}
    </div>
  )
}
