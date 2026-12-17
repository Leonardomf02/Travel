"""Que sítios é que um user já visitou — usado para os esconder dos voos/deals.

Um país conta como visitado se tiver cidades registadas OU se tiver sido
adicionado à mão (dá para marcar países onde não se aterra, como o Vaticano).
Devolve chaves (place_names): o código do país e o nome EN da cidade, para
"Alemanha" e "Germany", ou "Edimburgo" e "Edinburgh", contarem como o mesmo.
"""

import models
from place_names import city_key, country_key


def visited_countries(user: models.User) -> set[str]:
    keys = {country_key(p.country) for p in user.visited_places if p.country}
    keys |= {country_key(c.country) for c in user.visited_countries if c.country}
    return keys


def visited_cities(user: models.User) -> set[str]:
    return {city_key(p.city) for p in user.visited_places if p.city}
