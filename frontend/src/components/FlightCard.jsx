import { ExternalLink } from 'lucide-react';
import Flag from './Flag';
import FlightLeg from './FlightLeg';
import SaveButton from './SaveButton';
import { cityPt } from '../lib/destinations';
import { countryNamePt } from '../lib/countries';

// Links de reserva: um só, ou um par quando a ida e a volta são de companhias
// diferentes (não há deep link combinado).
function BookingLinks({ flight }) {
  if (flight.mixed_airlines && (flight.outbound_booking_url || flight.return_booking_url)) {
    return (
      <>
        <a
          href={flight.outbound_booking_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-brand-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-800"
        >
          Reservar ida
          <ExternalLink className="w-3 h-3" />
        </a>
        <a
          href={flight.return_booking_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-brand-700/40 px-3.5 py-2 text-xs font-semibold text-brand-800 transition-colors hover:bg-brand-700 hover:text-white dark:border-brand-400/40 dark:text-brand-300 dark:hover:bg-brand-600 dark:hover:text-white"
        >
          Reservar volta
          <ExternalLink className="w-3 h-3" />
        </a>
      </>
    );
  }
  if (!flight.booking_url) return null;
  return (
    <a
      href={flight.booking_url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 shrink-0 rounded-full bg-brand-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-800"
    >
      Reservar
      <ExternalLink className="w-3 h-3" />
    </a>
  );
}

// Cartão de voo partilhado pela pesquisa, pelos deals e pelos guardados.
// `flight` vem no shape canónico (o mesmo do normalizeFlight); os slots deixam
// cada página acrescentar só o que é seu (badges, desconto, tags do rodapé).
export default function FlightCard({
  flight,
  source,
  badges,
  priceExtra,
  footerLeft,
  borderClass = 'border-ink/[0.07] dark:border-white/[0.07]',
  className = '',
  style,
}) {
  const roundtrip = flight.trip_type !== 'oneway' && !!flight.return_date;
  return (
    <article
      className={`bg-paper-card dark:bg-paper-dark-card rounded-2xl border shadow-soft p-4 sm:p-6 transition-all duration-200 hover:shadow-soft-lg hover:-translate-y-0.5 ${borderClass} ${className}`}
      style={style}
    >
      {/* Topo: bandeira + destino + preço */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <Flag country={flight.destination_country} className="w-10 h-7" />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-display text-xl sm:text-2xl font-medium text-ink dark:text-white truncate">
                {cityPt(flight.destination_city, flight.destination_country) || flight.destination_code}
              </h3>
              {badges}
            </div>
            <div className="text-[13px] text-ink/45 dark:text-slate-400 mt-0.5 truncate">
              {countryNamePt(flight.destination_country)} · {flight.destination_code} · de {flight.origin_code}
            </div>
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-2xl sm:text-[2rem] font-semibold tracking-tight tabular-nums leading-none text-brand-700 dark:text-brand-300">
            €{flight.price.toFixed(0)}
          </div>
          <div className="text-xs text-ink/40 dark:text-slate-500 mt-1.5">
            {roundtrip
              ? flight.nights > 0
                ? `ida e volta · ${flight.nights} noite${flight.nights > 1 ? 's' : ''}`
                : 'ida e volta'
              : 'só ida'}
          </div>
          {priceExtra}
        </div>
      </div>

      <div className="border-t border-ink/[0.07] dark:border-white/[0.07] my-4" />

      {/* Pernas */}
      <div className="space-y-3">
        <FlightLeg
          label="Ida"
          labelColor="bg-brand-100/80 text-brand-800 dark:bg-brand-500/15 dark:text-brand-300"
          originCode={flight.origin_code}
          destCode={flight.destination_code}
          date={flight.outbound_date}
          depTime={flight.outbound_departure_time}
          arrTime={flight.outbound_arrival_time}
          airline={flight.outbound_airline}
        />
        {roundtrip && (
          <FlightLeg
            label="Volta"
            labelColor="bg-ink/[0.06] text-ink/70 dark:bg-white/10 dark:text-slate-300"
            originCode={flight.destination_code}
            destCode={flight.origin_code}
            date={flight.return_date}
            depTime={flight.return_departure_time}
            arrTime={flight.return_arrival_time}
            airline={flight.return_airline}
          />
        )}
      </div>

      {/* Rodapé: tags + guardar/reservar */}
      <div className="flex items-center justify-between gap-2 mt-4">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">{footerLeft}</div>
        <div className="flex items-center gap-1.5 shrink-0">
          <SaveButton flight={flight} source={source} />
          <BookingLinks flight={flight} />
        </div>
      </div>
    </article>
  );
}
