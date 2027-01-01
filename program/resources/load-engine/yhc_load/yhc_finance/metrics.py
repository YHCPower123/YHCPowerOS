"""Standard cashflow metrics; money stays rational until output serialization."""
from collections import OrderedDict
from decimal import Context,Decimal,ROUND_HALF_EVEN
from fractions import Fraction as F
from functools import lru_cache
from math import gcd,lcm
from threading import Lock

@lru_cache(maxsize=32768)
def _exact_text(numerator,denominator):
    text=format(Context(prec=80,rounding=ROUND_HALF_EVEN).divide(Decimal(numerator),Decimal(denominator)),'f')
    return text.rstrip('0').rstrip('.') if '.' in text else text

def exact_text(value):
    if not value:return '0'
    return _exact_text(value.numerator,value.denominator)

def metric(value=None,status='COMPLETE'):
    return dict(value=None if value is None else exact_text(value),status=status)

def _trim(poly):
    p=list(poly)
    while p and not p[-1]:p.pop()
    return p

def _evaluate(poly,x):
    value=F(0)
    for coefficient in reversed(poly):value=value*x+coefficient
    return value

def _integer_coefficients(poly):
    # Positive common scaling preserves signs, roots and Sturm variations.
    denominator=lcm(*(v.denominator for v in poly))
    coefficients=[v.numerator*(denominator//v.denominator) for v in poly]
    divisor=gcd(*coefficients)
    return [v//divisor for v in coefficients] if divisor else coefficients


def _polynomial_sign(coefficients,x):
    """Sign of P(n/d) using integer Horner: denominator d**degree is positive."""
    if not coefficients:return 0
    numerator,denominator=x.numerator,x.denominator
    value,power=coefficients[-1],denominator
    for coefficient in reversed(coefficients[:-1]):
        value=value*numerator+coefficient*power
        power*=denominator
    return (value>0)-(value<0)


def _remainder(a,b):
    # Integer pseudo-remainder: every step scales by abs(leading b)>0, so the
    # signs match the rational remainder that a Sturm chain requires.
    r=_trim(a);scale=abs(b[-1]);sign=1 if b[-1]>0 else -1
    while len(r)>=len(b) and r:
        factor=r[-1]*sign;offset=len(r)-len(b)
        r=[v*scale for v in r]
        for i,value in enumerate(b):r[offset+i]-=factor*value
        r=_trim(r)
        if r:
            divisor=gcd(*r);r=[v//divisor for v in r]
    return r

def _sturm(poly):
    def primitive(p):
        divisor=gcd(*p);return [v//divisor for v in p]
    first=_integer_coefficients(poly);chain=[first]
    derivative=_trim([i*first[i] for i in range(1,len(first))])
    if derivative:chain.append(primitive(derivative))
    while len(chain)>1:
        r=[-v for v in _remainder(chain[-2],chain[-1])]
        if not r:break
        chain.append(primitive(r))
    return chain

def _variations(chain,x):
    signs=[]
    for p in chain:
        value=p[-1] if x is None else _polynomial_sign(p,x)
        if value:signs.append(1 if value>0 else -1)
    return sum(a!=b for a,b in zip(signs,signs[1:]))

def _root_enclosure(coefficients,lo,hi,left):
    """Narrow dyadic (a/2**k,b/2**k) around the only sign change in (lo,hi].

    The bounds are proved by exact integer signs. They only let the bisection
    below know the sign at a midpoint outside them, never the answer itself.
    """
    guess_lo,guess_hi=lo,hi
    try:
        scale=max(abs(v) for v in coefficients);poly=[v/scale for v in coefficients]
        a,b=float(lo),float(hi)
        for _ in range(60):
            x=(a+b)/2;value=0.0
            for c in reversed(poly):value=value*x+c
            if (value>0)==(left>0):a=x
            else:b=x
        x=F((a+b)/2)
    except (OverflowError,ZeroDivisionError):return lo,hi
    slope=[i*v for i,v in enumerate(coefficients)][1:]
    # Newton doubles the correct digits; each point is cut to its useful bits.
    for bits in (100,200,400):
        n,d=x.numerator,x.denominator
        value=0;derivative=0;power=1
        for c in reversed(coefficients):value=value*n+c*power;power*=d
        power=1
        for c in reversed(slope):derivative=derivative*n+c*power;power*=d
        if not derivative:return lo,hi
        # P(n/d)=value/d**m, P'(n/d)=derivative/d**(m-1)
        x-=F(value,derivative*d);x=F((x.numerator<<bits)//x.denominator,1<<bits)
        if not lo<x<hi:return lo,hi
    margin=F(1,1<<360)
    a,b=x-margin,x+margin
    if a>lo and _polynomial_sign(coefficients,a)*left>0:guess_lo=a
    if b<hi and _polynomial_sign(coefficients,b)*left<0:guess_hi=b
    return guess_lo,guess_hi


def _bisect_single_sign_change(coefficients,hi,left):
    """Same midpoints, stop rule and result as Fraction bisection from (0,hi).

    Midpoints are a/2**k and b/2**k, so the comparisons are exact integers.
    """
    below,above=_root_enclosure(coefficients,F(0),hi,left)
    a,b,k=0,hi.numerator,0
    low_n,low_d,high_n,high_d=below.numerator,below.denominator,above.numerator,above.denominator
    for _ in range(16000):
        mid=a+b;a*=2;b*=2;k+=1
        if mid*low_d<=low_n<<k:value=left
        elif mid*high_d>=high_n<<k:value=-left
        else:value=_polynomial_sign(coefficients,F(mid,1<<k))
        if not value:return metric(F(1<<k,mid)-1)
        if (left>0)==(value>0):a=mid
        else:b=mid
        if a:
            one=1<<k
            # high-low=one*(b-a)/(a*b); both rates are scaled by a*b.
            magnitude=min(abs(one-b)*a,abs(one-a)*b)
            if magnitude and one*(b-a)*10**90<=magnitude:return metric(F(one*2,a+b)-1)
    return metric(status='MULTIPLE_OR_AMBIGUOUS_IRR')


def standard_irr(cashflows):
    if any(v is None for v in cashflows):return metric(status='MISSING')
    poly=_trim(cashflows)
    if not poly:return metric(status='NOT_APPLICABLE')
    if not any(v<0 for v in poly) or not any(v>0 for v in poly):return metric(status='NO_IRR')
    while poly and not poly[0]:poly.pop(0)
    signs=[1 if v>0 else -1 for v in poly if v]
    changes=sum(a!=b for a,b in zip(signs,signs[1:]))
    chain=None if changes==1 else _sturm(poly)
    zero_variations=None if chain is None else _variations(chain,F(0))
    count=1 if chain is None else zero_variations-_variations(chain,None)
    if count==0:return metric(status='NO_IRR')
    if count!=1:return metric(status='MULTIPLE_OR_AMBIGUOUS_IRR')
    # NPV(r)=P(x), x=1/(1+r)>0. Count roots before isolation; never choose
    # whichever rate happens to be closest to a guessed starting value.
    coefficients=_integer_coefficients(poly)
    lo=F(0);hi=F(1);left=_polynomial_sign(coefficients,lo)
    for _ in range(16000):
        at=_polynomial_sign(coefficients,hi)
        if not at:return metric(1/hi-1)
        if chain is None:
            if (left>0)!=(at>0):break
        elif zero_variations-_variations(chain,hi)==1:break
        hi*=2
    else:return metric(status='MULTIPLE_OR_AMBIGUOUS_IRR')
    # Unchanged Sturm count proved exactly one positive root. Opposite signs
    # now permit identical bisection decisions without recounting all roots.
    # Even-multiplicity roots retain the full variation path.
    if chain is not None and (left>0)!=(at>0):chain=None
    if chain is None:return _bisect_single_sign_change(coefficients,hi,left)
    relative=F(1,10**90)
    for _ in range(16000):
        mid=(lo+hi)/2;value=_polynomial_sign(coefficients,mid)
        if not value:return metric(1/mid-1)
        if zero_variations-_variations(chain,mid)==1:hi=mid
        else:lo=mid
        if lo:
            low_rate=1/hi-1;high_rate=1/lo-1
            magnitude=min(abs(low_rate),abs(high_rate))
            if magnitude and high_rate-low_rate<=magnitude*relative:return metric(1/((lo+hi)/2)-1)
    return metric(status='MULTIPLE_OR_AMBIGUOUS_IRR')

def payback(cashflows):
    if any(v is None for v in cashflows):return metric(status='MISSING')
    if not cashflows or cashflows[0]>=0:return metric(status='NOT_APPLICABLE')
    total=cashflows[0]
    for year,value in enumerate(cashflows[1:],1):
        previous=total;total+=value
        if total>=0 and value>0:return metric(F(year-1)-previous/value)
    return metric(status='NOT_RECOVERED_WITHIN_HORIZON')

_recent=OrderedDict();_recent_lock=Lock()

def cashflow_metrics(cashflows,discount):
    # A single-model project asks for the same series as COMBINED and as its own
    # scope. Only identical exact inputs are reused; callers get their own dicts.
    if isinstance(discount,F) and all(v is None or isinstance(v,F) for v in cashflows):
        key=(tuple(None if v is None else (v.numerator,v.denominator) for v in cashflows),discount.numerator,discount.denominator)
        with _recent_lock:
            found=_recent.get(key)
            if found is not None:_recent.move_to_end(key)
        if found is None:
            found=_cashflow_metrics(cashflows,discount)
            with _recent_lock:
                _recent[key]=found
                while len(_recent)>64:_recent.popitem(last=False)
        return {name:dict(value) for name,value in found.items()}
    return _cashflow_metrics(cashflows,discount)

def _cashflow_metrics(cashflows,discount):
    if not cashflows or not isinstance(discount,F) or discount<0:raise ValueError('FINANCE_INPUT_INVALID')
    if any(v is None for v in cashflows):return {key:metric(status='MISSING') for key in ('irr','payback','npv','dynamicPayback')}
    discounted=[value/(1+discount)**year for year,value in enumerate(cashflows)]
    return dict(irr=standard_irr(cashflows),payback=payback(cashflows),npv=metric(sum(discounted,F(0))),dynamicPayback=payback(discounted))
