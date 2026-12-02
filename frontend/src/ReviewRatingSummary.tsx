import { Star } from 'lucide-react';
import type { ReviewRating } from './api';
import './reviewRatingSummary.css';

export default function ReviewRatingSummary({
    averageRating,
    reviewCount = 0,
    showViewLabel = false
}: ReviewRating & { showViewLabel?: boolean }) {
    if (!reviewCount || averageRating == null) {
        return <span className="review-rating-summary unrated">리뷰 없음</span>;
    }
    return (
        <span className="review-rating-summary">
            <Star size={15} aria-hidden="true" />
            <span>
                <span className="sr-only">평균 별점 </span>
                {averageRating.toFixed(1)}
                <span className="sr-only">점, 5점 만점</span>
            </span>
            <span className="review-rating-count">
                리뷰 {reviewCount.toLocaleString('ko-KR')}개{showViewLabel && ' 보기'}
            </span>
        </span>
    );
}
